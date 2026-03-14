# Project Context

## Overview
This repository contains a minimal VS Code extension named "Sprut Extension".
It adds a custom Activity Bar container with an icon and a Tree View panel.
The tree is currently static and serves as a scaffold for future features.

## Goals
- Provide a minimal, reproducible starting point for a VS Code extension
- Expose an Activity Bar icon that opens a Tree View
- Keep the structure simple and easy to extend

## Tech Stack
- TypeScript
- VS Code Extension API
- Node.js tooling (npm, tsc)

## Key Files
- package.json: Extension manifest, activation, contributes, scripts
- tsconfig.json: TypeScript config
- src/extension.ts: Extension activation and TreeView registration
- src/treeDataProvider.ts: Static TreeDataProvider implementation
- .vscode/launch.json: F5 launch configuration for Extension Host
- .vscode/tasks.json: Build task for TypeScript
- media/sprut.svg: Activity Bar icon
- README.md: Basic usage and run instructions

## Build & Run (From Scratch)
1. Install dependencies:
   - `npm install`
2. Compile TypeScript:
   - `npm run compile`
3. Run in Extension Host (VS Code):
   - Open the folder in VS Code
   - Press `F5` (configuration: Run Extension)
4. Run via CLI:
   - `code --extensionDevelopmentPath=.`

## Expected Behavior
- A "Sprut" icon appears in the Activity Bar.
- Clicking it opens the "Sprut Tree" view.
- Tree shows a root item with a couple of children (static scaffold).

## Notes
- Tree data is static. Replace `SprutTreeDataProvider.getRootItem()` with dynamic data later.
- No tests are configured yet beyond a placeholder script.
