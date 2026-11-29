# WebContainer FileSystemTree Synchronization and Command Parser

This document provides a technical reference for how Nexus transforms Convex database file records into a WebContainer virtual `FileSystemTree`, manages incremental file synchronization and hot reloading, and tokenizes preview command strings for execution.

---

## 1. Overview

Nexus runs user projects in-browser using the WebAssembly-powered WebContainer API (`@webcontainer/api`). 

Because project files in Nexus are persisted reactively in a relational Convex data store, they must be converted into a hierarchical directory tree that WebContainer can mount into its in-memory virtual filesystem. As users create, modify, or delete files in the editor or through AI execution, changes must be synchronized into the running container without tearing down long-running development server processes.

Furthermore, commands such as installation (`npm install`) and dev server startup (`npm run dev`) must be broken down from raw command strings into an executable binary and an array of argument strings for `container.spawn(executable, args)`.

### Architecture & Data Flow

```mermaid
flowchart TD
    subgraph Convex ["Convex Backend"]
        FileDocs[("File Records: Doc<'files'>[]")]
    end

    subgraph PreviewHook ["useWebContainer Hook"]
        useFiles["useFiles(projectId) (reactive query)"]
        FileDocs --> useFiles
        
        subgraph InitialBoot ["Initial Boot Phase"]
            buildTree["buildFileTree(files)"]
            extractInitial["extractFileTreeSnapshot(files)"]
            mountCall["container.mount(FileSystemTree)"]
            initSnapshot["previousSnapshotRef = initialSnapshot"]
            
            useFiles --> buildTree
            buildTree --> mountCall
            useFiles --> extractInitial --> initSnapshot
        end
        
        subgraph CommandExecution ["Command Parsing & Execution"]
            rawInstall["settings.installCommand || 'npm install'"]
            rawDev["settings.devCommand || 'npm run dev'"]
            parser["parseCommand(rawCommand)"]
            spawnCalls["container.spawn(executable, args, options)"]
            
            rawInstall --> parser
            rawDev --> parser
            parser --> spawnCalls
        end

        subgraph IncrementalSync ["Incremental Sync Phase (useEffect)"]
            extractCurrent["extractFileTreeSnapshot(files)"]
            diffCalc["computeFileTreeDiff(prevSnapshot, currentSnapshot)"]
            syncQueue["syncQueueRef (sequential Promise chain)"]
            applyFS["container.fs operations (mkdir, rm, writeFile)"]
            advanceSnapshot["previousSnapshotRef = currentSnapshot"]

            useFiles -.->|"on files update"| extractCurrent
            extractCurrent --> diffCalc
            diffCalc --> syncQueue
            syncQueue --> applyFS
            applyFS --> advanceSnapshot
        end
    end

    subgraph WebContainerRuntime ["WebContainer API Runtime"]
        mountCall --> VFS[("Virtual File System")]
        applyFS --> VFS
        VFS --> DevServerWatcher["Vite / Next.js / Webpack HMR Watcher"]
        DevServerWatcher --> HMRReload["Hot Module Replacement (Browser Iframe)"]
    end
```

---

## 2. Convex File Record Structure

In Nexus, project files and directories are stored in the Convex database table `files` defined in [`convex/schema.ts`](../convex/schema.ts).

Each document in this collection implements the TypeScript type `FileDoc` (`Doc<"files">`):

```typescript
type FileDoc = {
  _id: Id<"files">;
  _creationTime: number;
  projectId: Id<"projects">;
  parentId?: Id<"files">;
  name: string;
  type: "file" | "folder";
  content?: string;         // Present only for text files
  storageId?: Id<"_storage">; // Present only for binary files
  updatedAt: number;
};
```

### Field Definitions & Consumption

| Field Name | Type | Purpose | Consumption in File-Tree Utilities |
| :--- | :--- | :--- | :--- |
| `_id` | `Id<"files">` | Unique document identifier in Convex. | Key for parent-child relationship lookups in `filesMap` and cycle detection in `visited` sets. |
| `projectId` | `Id<"projects">` | Identifies the project owning the file. | Scopes the reactive file subscription in `useFiles(projectId)`. |
| `parentId` | `Id<"files"> \| undefined` | Points to the parent folder document ID. `undefined` represents the project root. | Traversed upwards to determine relative file paths (e.g., `src/components/button.tsx`). |
| `name` | `string` | Base name of the file or folder (e.g., `button.tsx`, `components`). | Aggregated into path segments during tree resolution. |
| `type` | `"file" \| "folder"` | Discriminates between leaf file nodes and directory containers. | Used to determine node structure (`{ file: ... }` vs `{ directory: ... }`) and directory pruning. |
| `content` | `string \| undefined` | UTF-8 text payload for text files. | Populates `file.contents` in the WebContainer `FileSystemTree` and snapshot content maps. |
| `storageId` | `Id<"_storage"> \| undefined` | Convex binary storage reference for binary files (images, audio, blobs). | **Exclusion filter:** files with a `storageId` are skipped by `buildFileTree` and `extractFileTreeSnapshot`. |
| `updatedAt` | `number` | Unix timestamp of the last edit. | Used in editor state; diffing in the preview uses exact string equality of `content`. |

---

## 3. FileSystemTree Construction (`file-tree.ts`)

The primary utility [`src/features/preview/utils/file-tree.ts`](../src/features/preview/utils/file-tree.ts) converts a flat array of `FileDoc[]` into a nested WebContainer `FileSystemTree`.

### Output Structure

The WebContainer API expects a tree adhering to the following structure:

```typescript
type FileSystemTree = {
  [name: string]: DirectoryNode | FileNode;
};

type DirectoryNode = {
  directory: FileSystemTree;
};

type FileNode = {
  file: {
    contents: string | Uint8Array;
  };
};
```

### Path Resolution (`getPath` / `getFilePath`)

Because Convex stores records as a flat collection with `parentId` pointers, paths must be resolved bottom-up:

1. Look up the file in `filesMap` (`Map<Id<"files">, FileDoc>`).
2. Start with an array containing the entity's own `name`: `[file.name]`.
3. Walk up the `parentId` chain, prepending each parent folder's `name` to the array (`parts.unshift(parent.name)`).
4. **Cycle Protection:** A `visited = new Set<Id<"files">>([file._id])` set is initialized. If `visited.has(parentId)`, the loop immediately breaks, preventing infinite loops on corrupted or cyclic database records.
5. **Missing Parent Handling:** If `parentId` cannot be found in `filesMap` (e.g. an orphaned record or deleted parent folder), traversal stops, and the path resolves from the lowest available ancestor.

### Tree Traversal & Node Insertion (`buildFileTree`)

`buildFileTree(files: FileDoc[])` builds the tree iteratively:

1. **Path Segments:** For each `file`, `getPath(file)` returns segments like `["src", "components", "button.tsx"]`.
2. **Intermediate Folders:** Traverses intermediate segments `0 <= i < pathParts.length - 1`. If `current[part]` does not exist or lacks a `directory` key, it creates `{ directory: {} }` and advances the pointer.
3. **Leaf Nodes (`isLast === true`):**
   - **Folders (`type === "folder"`):** If `current[part]` does not already contain a `directory` object, `{ directory: {} }` is set. If child files have already populated `current[part].directory` (due to array iteration order), existing children are preserved.
   - **Files (`type === "file"`):** Only files that satisfy `!file.storageId && file.content !== undefined` are added:
     ```typescript
     current[part] = { file: { contents: file.content } };
     ```
   - **Binary & Empty Files:** Any file with a `storageId` or whose `content` is `undefined` is omitted from the virtual tree.

### Example: Convex Records to FileSystemTree

#### Input Records
```json
[
  {
    "_id": "f_root_pkg",
    "name": "package.json",
    "type": "file",
    "content": "{\"name\": \"my-app\"}"
  },
  {
    "_id": "f_folder_src",
    "name": "src",
    "type": "folder"
  },
  {
    "_id": "f_file_index",
    "parentId": "f_folder_src",
    "name": "index.js",
    "type": "file",
    "content": "console.log('started');"
  },
  {
    "_id": "f_file_logo",
    "parentId": "f_folder_src",
    "name": "logo.png",
    "type": "file",
    "storageId": "kg23..."
  }
]
```

#### Generated WebContainer FileSystemTree
```json
{
  "package.json": {
    "file": {
      "contents": "{\"name\": \"my-app\"}"
    }
  },
  "src": {
    "directory": {
      "index.js": {
        "file": {
          "contents": "console.log('started');"
        }
      }
    }
  }
}
```
*(Notice that `logo.png` is omitted because it has a `storageId`).*

---

## 4. File Synchronization and Update Semantics

The preview lifecycle in [`src/features/preview/hooks/use-webcontainer.ts`](../src/features/preview/hooks/use-webcontainer.ts) clearly differentiates between **Initial Mount** and **Subsequent Incremental Synchronization**.

### Initial Boot vs. Incremental Synchronization

```
                    ┌────────────────────────────┐
                    │ Project Loaded / Booting   │
                    └─────────────┬──────────────┘
                                  │
                                  ▼
                    ┌────────────────────────────┐
                    │ buildFileTree(files)       │
                    │ container.mount(tree)      │
                    └─────────────┬──────────────┘
                                  │
                                  ▼
                    ┌────────────────────────────┐
                    │ extractFileTreeSnapshot()  │
                    │ previousSnapshotRef = snap │
                    └─────────────┬──────────────┘
                                  │
                         [ Status: "running" ]
                                  │
         ┌────────────────────────┴────────────────────────┐
         │                                                 │
         ▼ (Files Update: User Edits / Autosave)           ▼ (Project Switch / Restart)
┌─────────────────────────────────┐               ┌─────────────────────────────────┐
│ Incremental Diff Synchronization│               │ Teardown & Full Re-Mount        │
│ • computeFileTreeDiff           │               │ • Kill active shell/processes   │
│ • Sequential Queue              │               │ • teardownWebContainer()        │
│ • container.fs.mkdir/rm/writeFile│              │ • Clear previousSnapshotRef     │
└─────────────────────────────────┘               └─────────────────────────────────┘
```

1. **Initial Mount:**
   - WebContainer boots with Cross-Origin Embedder Policy (`coep: "credentialless"`).
   - `buildFileTree(files)` creates the initial hierarchy.
   - `container.mount(fileTree)` performs a full bulk mount.
   - `previousSnapshotRef.current` is set to `extractFileTreeSnapshot(files)`.
2. **Subsequent Synchronization:**
   - Handled in a dedicated `useEffect` listening to `[files, status, resyncTrigger]`.
   - **Incremental, NOT full re-mount:** Instead of remounting the entire tree, Nexus extracts snapshots, computes the delta, and mutates only changed files and directories via `container.fs`.

### Snapshot Extraction (`extractFileTreeSnapshot`)

A `FileTreeSnapshot` represents the state of the workspace as two lookup structures:
```typescript
interface FileTreeSnapshot {
  files: Map<string, string>; // Normalized path -> content
  directories: Set<string>;   // Set of all directory paths
}
```

- When traversing files, all ancestor directories are decomposed and added to `directories` (e.g. `src/utils/math.ts` adds `src` and `src/utils`).
- Explicit folder records (`type === "folder"`) are also added to `directories`, ensuring empty folders are represented.

### Diff Computation (`computeFileTreeDiff`)

`computeFileTreeDiff(prev: FileTreeSnapshot, current: FileTreeSnapshot)` yields:
- `filesToDelete`: Paths present in `prev.files` but missing from `current.files`.
- `filesToWrite`: Paths present in `current.files` where content differs from `prev.files.get(path)` (handles both additions and modifications).
- `directoriesToCreate`: Directories present in `current` but absent in `prev`, sorted **shallowest-first** (`a.split("/").length - b.split("/").length`) so parents are created before children.
- `directoriesToDelete`: Directories present in `prev` but absent in `current`, sorted **deepest-first** (`b.split("/").length - a.split("/").length`) so child folders are removed cleanly before parent folders.

### Execution Order & Error Semantics

Synchronization operations are dispatched through `container.fs` in strict order:

1. **Directories to Create:** `container.fs.mkdir(dir, { recursive: true })`.
2. **Files to Delete:** `container.fs.rm(oldPath, { recursive: true })`.
   - If an `ENOENT` error occurs (file was already deleted), it is caught and safely ignored. Any other file system error throws `PreviewSyncError`.
3. **Directories to Delete:** `container.fs.rm(dirPath, { recursive: true })` (deepest first).
   - `ENOENT` errors are safely ignored; other errors throw `PreviewSyncError`.
4. **Files to Write:** 
   - Ensures parent directory exists (`mkdir` with `recursive: true`).
   - Writes file: `container.fs.writeFile(filePath, content)`.

---

## 5. Hot-Reload and Synchronization Guards

To prevent race conditions, corrupted file states, and duplicate reloads, `useWebContainer` implements several runtime guards:

### 1. Sequential Promise Queue (`syncQueueRef`)
- **Guard:** `syncQueueRef.current = syncQueueRef.current.then(...)`.
- **Purpose:** All synchronization runs are serialized into a single Promise queue. Even if Convex triggers multiple rapid reactive updates (e.g. typing or batch file writes), file system operations are never executed concurrently against the WebContainer filesystem.

### 2. Sequence Counter & Stale Result Protection (`syncSequenceRef`)
- **Guard:** `const currentSyncSeq = ++syncSequenceRef.current`.
- **Purpose:** Detects if a new synchronization update was enqueued while an earlier one was processing.
- **Behavior:** Status updates like `setSyncError(null)` are only applied if `currentSyncSeq >= syncSequenceRef.current`, ensuring stale resolutions never overwrite newer errors.

### 3. Active Sync Counter & Indicator (`activeSyncCountRef` & `isSyncing`)
- **Guard:** `activeSyncCountRef.current` increments upon entering the effect and decrements in `.finally()`.
- **Behavior:** `isSyncing` remains `true` until all pending queue tasks settle (`activeSyncCountRef.current === 0`). The UI uses `isStale = Boolean(syncError || (isSyncing && status === "running"))` to show a synchronization badge.

### 4. Baseline Mount Skip Guard
- **Guard:**
  ```typescript
  if (prevSnapshot.files.size === 0 && prevSnapshot.directories.size === 0) {
    previousSnapshotRef.current = currentSnapshot;
    return;
  }
  ```
- **Purpose:** Prevents re-writing the entire project immediately after boot. The initial mount already created all files.

### 5. Snapshot Advance on Success Only
- **Guard:** `previousSnapshotRef.current = currentSnapshot` is set only after **all** writes and deletions succeed.
- **Behavior:** If writing fails partway through (e.g. out of memory, invalid characters), the snapshot is **not** advanced. The uncommitted changes remain pending and will be automatically re-attempted during the next synchronization or manual `resync()`.

### 6. Container & Effect Active Checks
- **Guard:** `if (!isEffectActive || containerRef.current !== container) return;`
- **Purpose:** Cancels in-flight synchronization tasks if the component unmounts, the preview is disabled, or the project switches.

---

## 6. Preview Command Parser (`command-parser.ts`)

WebContainer processes are spawned directly via binary execution (`container.spawn(bin, args)`), not through an intermediate shell. The utility [`src/features/preview/utils/command-parser.ts`](../src/features/preview/utils/command-parser.ts) parses user-configured install and development command strings.

### Parser Stages & State Machine

The parser implements a single-pass character-by-character tokenizer using four internal states:

- `inSingleQuote`: Active inside `'...'`.
- `inDoubleQuote`: Active inside `"..."`.
- `isEscaped`: Active immediately after an unquoted backslash `\`.
- `inToken`: Tracks whether characters (including empty quotes `""`) have contributed to the current token.

```
       ┌────────────────────────────────────────────────────────┐
       │                       Start / Loop                     │
       └───────┬──────────────┬──────────────┬───────────┬──────┘
               │              │              │           │
          char == "'"    char == '"'    char == "\"   char == \s
               │              │              │           │
               ▼              ▼              ▼           ▼
        ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────────┐
        │InSingle    │ │InDouble    │ │isEscaped   │ │Delimiter:  │
        │Quote State │ │Quote State │ │(next char  │ │Push token  │
        │(literal    │ │(escapes \",│ │is literal) │ │if inToken  │
        │until next')│ │\\, \$, \`) │ └────────────┘ └────────────┘
        └────────────┘ └────────────┘
```

### Parsing Rules

1. **Whitespace Delimitation:** Unquoted whitespace (`\s`, including spaces, tabs, newlines) terminates the current token. Multiple consecutive spaces are collapsed.
2. **Single Quotes (`'...'`):** Everything between single quotes is treated literally. No escape sequences are processed inside single quotes.
3. **Double Quotes (`"..."`):**
   - Whitespace does not split tokens.
   - Backslash escapes special characters: `\"`, `\\`, `\$`, and `` \` `` have the backslash removed and the character added literally.
   - For other characters (e.g. `\n`, `\t`, `\a`), the backslash is preserved literally (`\n`) for predictable developer arguments.
   - A trailing backslash inside double quotes throws `CommandParseError("Trailing backslash in double-quoted string")`.
4. **Unquoted Backslash (`\`):** Escapes the immediate next character, treating it as a literal token constituent (e.g. `Nexus\ App` produces a single token `"Nexus App"`).
5. **Empty Quoted Arguments:** Tokens like `node app.js ""` or `node app.js ''` set `inToken = true` and produce empty string arguments `["app.js", ""]`.
6. **Token Adjacency (Mixed Quotes):** Tokens without whitespace between quoted and unquoted parts are concatenated into a single token (e.g. `--prefix="my dir"/dist` produces `"--prefix=my dir/dist"`).

### Verified Parser Examples

The following examples reflect actual unit test cases from [`tests/unit/command-parser.test.ts`](../tests/unit/command-parser.test.ts):

| Raw Command String | Output `executable` | Output `args` | Explanation |
| :--- | :--- | :--- | :--- |
| `npm install` | `"npm"` | `["install"]` | Standard whitespace tokenization. |
| `npm run test -- --watch --coverage` | `"npm"` | `["run", "test", "--", "--watch", "--coverage"]` | Argument flags preserved. |
| `  npm   install  --save-dev  ` | `"npm"` | `["install", "--save-dev"]` | Leading, trailing, and consecutive whitespace collapsed. |
| `\t\n node index.js \n\t` | `"node"` | `["index.js"]` | Mixed whitespace characters handled. |
| `vite` | `"vite"` | `[]` | Single executable with no arguments. |
| `pnpm --dir "my app" install` | `"pnpm"` | `["--dir", "my app", "install"]` | Double quotes preserve internal spaces. |
| `node scripts/start.js --name 'Nexus App'` | `"node"` | `["scripts/start.js", "--name", "Nexus App"]` | Single quotes preserve internal spaces. |
| `node app.js ""` | `"node"` | `["app.js", ""]` | Empty double quotes produce an empty string argument. |
| `node app.js ''` | `"node"` | `["app.js", ""]` | Empty single quotes produce an empty string argument. |
| `node app.js "" ''` | `"node"` | `["app.js", "", ""]` | Multiple empty arguments preserved. |
| `"my custom binary" arg1 arg2` | `"my custom binary"` | `["arg1", "arg2"]` | Double-quoted executable with space. |
| `node scripts/start.js --name Nexus\ App` | `"node"` | `["scripts/start.js", "--name", "Nexus App"]` | Backslash escapes space outside quotes. |
| `node app.js --message "Say \"hello\""` | `"node"` | `["app.js", "--message", "Say \"hello\""]` | Escaped double quote inside double quotes. |
| `node app.js --msg It\'s\ fine` | `"node"` | `["app.js", "--msg", "It's fine"]` | Escaped single quote and space. |
| `node app.js --path "C:\\Users\\nexus"` | `"node"` | `["app.js", "--path", "C:\\Users\\nexus"]` | Escaped backslashes in path. |
| `node app.js --dir="my cool dir"/build` | `"node"` | `["app.js", "--dir=my cool dir/build"]` | Mixed quoted and unquoted adjacent segments. |
| `echo 'Hello '"World"` | `"echo"` | `["Hello World"]` | Adjacent single and double quotes merged. |

---

## 7. Supported Syntax vs. Unsupported Syntax

### Explicitly Supported Syntax
- Whitespace separation (spaces, tabs, newlines).
- Double-quoted strings (`"..."`).
- Single-quoted strings (`'...'`).
- Escaped spaces (`\ `).
- Escaped quotes (`\"` within `"..."` or `\'` unquoted).
- Escaped backslashes (`\\`).
- Empty quoted arguments (`""` or `''`).
- Adjacent token concatanation (`--dir="foo bar"`).

### Explicitly Unsupported Syntax (Treated as Literal Text)

Because commands are executed directly via `container.spawn()` and **not** through `/bin/sh`, shell-specific operators and expansions are **not interpreted**:

| Syntax / Pattern | Behavior in Nexus | Reason |
| :--- | :--- | :--- |
| Environment variables (`$PORT`, `$VAR`) | Passed literally: `["--port", "$PORT"]` | No shell expansion; environment variables must be configured in `settings.envVariables`. |
| Chaining operators (`&&`, `\|\|`, `;`) | Passed literally as arguments to the binary | Not a shell script interpreter; processes cannot be chained in one command string. |
| Pipes (`\|`) | Passed literally as `"\|"` argument | Process pipe redirection is not supported by `parseCommand`. |
| Redirections (`>`, `<`, `2>&1`) | Passed literally as arguments | File descriptor redirection is not supported. |
| Command substitution (`$(cmd)`, `` `cmd` ``) | Passed literally: `["$(cmd)"]` | Subshell execution is prohibited for security and simplicity. |
| Globbing (`*.js`, `src/**/*.ts`) | Passed literally: `["*.js"]` | Pathname expansion is not performed; Node binaries must handle globs internally. |

---

## 8. Error Handling and Limitations

### Command Parser Errors (`CommandParseError`)

The parser throws `CommandParseError` for invalid command inputs:

| Condition | Example | Thrown Error Message |
| :--- | :--- | :--- |
| Empty string or whitespace | `""`, `"   \t\n  "` | `"Command cannot be empty"` |
| Unclosed double quote | `npm install "my package` | `"Unclosed double quote in command"` |
| Unclosed single quote | `node app.js 'unfinished` | `"Unclosed single quote in command"` |
| Trailing escape character | `node app.js \` | `"Trailing backslash at end of command"` |
| Trailing escape in double quote | `node app.js "test\` | `"Trailing backslash in double-quoted string"` |
| Quoted empty command | `""`, `''` | `"Command contains no executable"` |

### File-Tree & Synchronization Limitations

1. **Binary Storage Files Skipped:**
   Files with a `storageId` (binary images, PDFs, ZIP archives stored in Convex storage) are not mounted into the WebContainer filesystem.
2. **Circular Parent Hierarchies:**
   If database corruption introduces a circular reference (e.g. Folder A has parent Folder B, and Folder B has parent Folder A), `getPath` halts upon detecting an already visited `_id`, preventing stack overflow.
3. **Synchronization Errors Surfaced to UI:**
   When `container.fs` operations fail (e.g. disk quota or read-only errors), a user-safe `PreviewSyncError` message is captured and set to `syncError`:
   - Creation failure: `"Couldn't create the folder \"<dir>\" in the preview."`
   - Removal failure: `"Couldn't remove the file \"<path>\" from the preview."`
   - Write failure: `"Couldn't write the file \"<path>\" to the preview."`
   - Generic fallback: `"Couldn't synchronize the latest project files to the preview."`

---

## 9. Relevant Source References

### Source Files
- [`src/features/preview/utils/file-tree.ts`](../src/features/preview/utils/file-tree.ts) — Tree construction, snapshots, and diff computation.
- [`src/features/preview/utils/command-parser.ts`](../src/features/preview/utils/command-parser.ts) — Command tokenization and validation.
- [`src/features/preview/hooks/use-webcontainer.ts`](../src/features/preview/hooks/use-webcontainer.ts) — WebContainer lifecycle, process spawning, and incremental synchronization queue.
- [`convex/schema.ts`](../convex/schema.ts) — Schema definitions for `projects` and `files` collections.

### Unit Tests
- [`tests/unit/file-tree.test.ts`](../tests/unit/file-tree.test.ts) — Unit tests for path resolution, tree building, cycle protection, snapshots, and diffing.
- [`tests/unit/command-parser.test.ts`](../tests/unit/command-parser.test.ts) — Unit tests for tokenization, quotes, escapes, literal shell tokens, and error cases.
- [`tests/unit/webcontainer-preview-sync.test.ts`](../tests/unit/webcontainer-preview-sync.test.ts) — Unit tests for incremental synchronization behavior, error classification, and queuing.
