"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const path = __importStar(require("path"));
const fs = __importStar(require("fs/promises"));
const module_1 = require("module");
const treeDataProvider_1 = require("./treeDataProvider");
function activate(context) {
    const provider = new treeDataProvider_1.SprutTreeDataProvider(context);
    const treeView = vscode.window.createTreeView("sprutView", {
        treeDataProvider: provider
    });
    const addConnectionCommand = vscode.commands.registerCommand("sprut.addConnection", async () => {
        const nonce = getNonce();
        const panel = vscode.window.createWebviewPanel("sprutAddConnection", "Add connection", vscode.ViewColumn.One, { enableScripts: true });
        const connectors = await loadConnectors(context.extensionPath, panel.webview);
        panel.webview.html = getAddConnectionHtml(nonce, panel.webview.cspSource, connectors);
        panel.webview.onDidReceiveMessage(async (message) => {
            if (!message || message.type !== "connectorAction") {
                return;
            }
            const action = message.action;
            if (!action || !action.onClick) {
                return;
            }
            if (action.onClick.type === "close") {
                panel.dispose();
                return;
            }
            if (action.onClick.type === "notify") {
                const text = action.onClick.message || "Action executed.";
                void vscode.window.showInformationMessage(text);
                return;
            }
            if (action.onClick.type === "command" && action.onClick.command) {
                void vscode.commands.executeCommand(action.onClick.command);
                return;
            }
            if (action.onClick.type === "save") {
                const payload = message.payload;
                if (!payload || !payload.provider || !payload.data) {
                    void vscode.window.showWarningMessage("Nothing to save.");
                    return;
                }
                await saveConnectionToGlobalState(context, payload.provider, payload.data);
                provider.refresh();
                void vscode.window.showInformationMessage("Connection saved.");
            }
        }, undefined, context.subscriptions);
    });
    const deleteConnectionCommand = vscode.commands.registerCommand("sprut.deleteConnection", async (item) => {
        const connectionId = item?.connectionId || item?.id;
        if (!connectionId) {
            void vscode.window.showWarningMessage("No connection selected.");
            return;
        }
        await deleteConnectionFromGlobalState(context, String(connectionId));
        provider.refresh();
        void vscode.window.showInformationMessage("Connection deleted.");
    });
    const refreshConnectionCommand = vscode.commands.registerCommand("sprut.refreshConnection", async () => {
        provider.refresh();
        void vscode.window.showInformationMessage("Connections refreshed.");
    });
    const openConnectorItemCommand = vscode.commands.registerCommand("sprut.openConnectorItem", async (item) => {
        if (!item?.connection || !item.openHandlerPath) {
            void vscode.window.showWarningMessage("No handler for this item.");
            return;
        }
        await openConnectorPanel(item.openHandlerPath, item.connection, item.openPayload, item.openTitle || String(item.label), context);
    });
    const connectorActionRefreshCommand = vscode.commands.registerCommand("sprut.connectorActionRefresh", async (item) => {
        await runConnectorTreeAction(item, "refresh", provider, context);
    });
    const connectorActionAddCommand = vscode.commands.registerCommand("sprut.connectorActionAdd", async (item) => {
        await runConnectorTreeAction(item, "add", provider, context);
    });
    const connectorActionConsoleCommand = vscode.commands.registerCommand("sprut.connectorActionConsole", async (item) => {
        await runConnectorTreeAction(item, "console", provider, context);
    });
    context.subscriptions.push(treeView, addConnectionCommand, deleteConnectionCommand, refreshConnectionCommand, openConnectorItemCommand, connectorActionRefreshCommand, connectorActionAddCommand, connectorActionConsoleCommand);
}
function deactivate() { }
function getAddConnectionHtml(nonce, cspSource, connectors) {
    const safeConnectors = JSON.stringify(connectors).replace(/</g, "\\u003c");
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} https: data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <title>Add connection</title>
  <style>
    body {
      font-family: var(--vscode-font-family);
      margin: 0;
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
    }
    * {
      box-sizing: border-box;
    }
    .layout {
      display: grid;
      grid-template-columns: 240px 1fr;
      min-height: 100vh;
    }
    .sidebar {
      border-right: 1px solid var(--vscode-editorGroup-border);
      padding: 16px 12px;
      background: var(--vscode-sideBar-background);
    }
    .content {
      padding: 24px 28px;
    }
    .title {
      font-size: 18px;
      font-weight: 600;
      margin: 0 0 16px 0;
    }
    .hint {
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
      margin-top: 6px;
    }
    .group {
      margin-bottom: 14px;
    }
    .group-title {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--vscode-descriptionForeground);
      margin: 0 0 6px 6px;
    }
    .tree-item {
      width: 100%;
      text-align: left;
      padding: 6px 8px;
      border-radius: 6px;
      border: 1px solid transparent;
      background: transparent;
      color: inherit;
      cursor: pointer;
    }
    .tree-item:hover {
      background: var(--vscode-list-hoverBackground);
    }
    .tree-item.selected {
      background: var(--vscode-list-activeSelectionBackground);
      color: var(--vscode-list-activeSelectionForeground);
      border-color: var(--vscode-focusBorder);
    }
    .item-row {
      display: grid;
      grid-template-columns: 16px 1fr;
      gap: 8px;
      align-items: center;
    }
    .item-row img {
      width: 16px;
      height: 16px;
    }
    .form {
      max-width: 520px;
      display: grid;
      gap: 12px;
    }
    .actions {
      margin-top: 16px;
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    .btn {
      border: 1px solid transparent;
      border-radius: 4px;
      padding: 6px 14px;
      cursor: pointer;
      font-size: 12px;
    }
    .btn.primary {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }
    .btn.primary:hover {
      background: var(--vscode-button-hoverBackground);
    }
    .btn.secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    .btn.secondary:hover {
      background: var(--vscode-button-secondaryHoverBackground);
    }
    .field {
      display: grid;
      gap: 6px;
    }
    label {
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
    }
    input {
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border);
      border-radius: 4px;
      padding: 8px 10px;
      outline: none;
    }
    input:focus {
      border-color: var(--vscode-focusBorder);
    }
  </style>
</head>
<body>
  <div class="layout">
    <aside class="sidebar">
      <div id="sidebar"></div>
    </aside>
    <main class="content">
      <div class="title" id="form-title">Select a connection</div>
      <div class="hint" id="form-hint">Choose a provider on the left to edit its settings.</div>
      <form class="form" id="connection-form" autocomplete="off">
        <div class="field" id="group-field">
          <label for="group">Group</label>
          <input id="group" name="group" type="text" placeholder="dir1/dir2" />
        </div>
        <fieldset id="form-fields" disabled>
          <input type="hidden" id="provider" name="provider" value="" />
          <div id="dynamic-fields"></div>
        </fieldset>
        <div class="actions" id="action-buttons"></div>
      </form>
    </main>
  </div>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const connectors = ${safeConnectors};
    const sidebar = document.getElementById("sidebar");
    const fields = document.getElementById("form-fields");
    const dynamicFields = document.getElementById("dynamic-fields");
    const actionButtons = document.getElementById("action-buttons");
    const providerInput = document.getElementById("provider");
    const formTitle = document.getElementById("form-title");
    const formHint = document.getElementById("form-hint");

    const categoryOrder = ["Database", "Queue", "Storage"];
    const categories = new Map();

    connectors.forEach((connector) => {
      if (!categories.has(connector.category)) {
        categories.set(connector.category, []);
      }
      categories.get(connector.category).push(connector);
    });

    const categoryNames = Array.from(categories.keys()).sort((a, b) => {
      const aIndex = categoryOrder.indexOf(a);
      const bIndex = categoryOrder.indexOf(b);
      if (aIndex === -1 && bIndex === -1) return a.localeCompare(b);
      if (aIndex === -1) return 1;
      if (bIndex === -1) return -1;
      return aIndex - bIndex;
    });

    let allItems = [];

    if (connectors.length === 0) {
      sidebar.innerHTML = '<div class=\"hint\">No connectors found. Add one in the connectors folder.</div>';
    } else {
      categoryNames.forEach((category) => {
        const group = document.createElement("div");
        group.className = "group";

        const title = document.createElement("div");
        title.className = "group-title";
        title.textContent = category;
        group.appendChild(title);

        const items = categories.get(category).sort((a, b) => a.name.localeCompare(b.name));
        items.forEach((connector) => {
          const button = document.createElement("button");
          button.className = "tree-item";
          button.type = "button";
          button.dataset.provider = connector.id;
          button.dataset.title = connector.name;
          button.dataset.port = connector.defaultPort ? String(connector.defaultPort) : "";

          button.innerHTML = '<span class=\"item-row\">' +
            '<img alt=\"\" src=\"' + connector.iconUri + '\" />' +
            '<span>' + connector.name.toLowerCase() + '</span>' +
            '</span>';

          group.appendChild(button);
          allItems.push(button);
        });

        sidebar.appendChild(group);
      });
    }

    allItems.forEach((item) => {
      item.addEventListener("click", () => {
        allItems.forEach((other) => other.classList.remove("selected"));
        item.classList.add("selected");

        const provider = item.dataset.provider || "";
        const title = item.dataset.title || "Connection";
        providerInput.value = provider;
        formTitle.textContent = title + " connection";
        formHint.textContent = "Fill in the credentials for " + title + ".";
        fields.disabled = false;

        const port = item.dataset.port || "";
        const connector = connectors.find((c) => c.id === provider);
        renderFields(connector, port);
        renderActions(connector);
      });
    });

    function renderFields(connector, port) {
      dynamicFields.innerHTML = "";
      if (!connector || !connector.form || !Array.isArray(connector.form.fields)) {
        dynamicFields.innerHTML = '<div class="hint">No form definition for this connector.</div>';
        return;
      }

      connector.form.fields.forEach((field) => {
        const wrapper = document.createElement("div");
        wrapper.className = "field";

        const label = document.createElement("label");
        label.setAttribute("for", field.id);
        label.textContent = field.label || field.id;

        const input = document.createElement("input");
        input.id = field.id;
        input.name = field.id;
        input.type = field.type || "text";
        if (field.placeholder) {
          input.placeholder = field.placeholder;
        }
        if (field.id === "port" && port) {
          input.value = port;
        }

        wrapper.appendChild(label);
        wrapper.appendChild(input);
        dynamicFields.appendChild(wrapper);
      });
    }

    function renderActions(connector) {
      actionButtons.innerHTML = "";
      if (!connector || !connector.form || !Array.isArray(connector.form.actions)) {
        return;
      }

      connector.form.actions.forEach((action) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn " + (action.style || "primary");
        button.textContent = action.label || action.id;
        button.addEventListener("click", () => {
          const formData = collectFormData();
          vscode.postMessage({ type: "connectorAction", action, payload: formData });
        });

        actionButtons.appendChild(button);
      });
    }

    function collectFormData() {
      const form = document.getElementById("connection-form");
      const data = {};
      const formData = new FormData(form);
      formData.forEach((value, key) => {
        data[key] = String(value);
      });
      return { provider: providerInput.value, data };
    }
  </script>
</body>
</html>`;
}
function getNonce() {
    let text = "";
    const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    for (let i = 0; i < 32; i += 1) {
        text += possible.charAt(Math.floor(Math.random() * possible.length));
    }
    return text;
}
async function loadConnectors(extensionPath, webview) {
    const connectorsRoot = path.join(extensionPath, "connectors");
    let entries = [];
    try {
        entries = await fs.readdir(connectorsRoot, { withFileTypes: true });
    }
    catch {
        return [];
    }
    const results = [];
    for (const entry of entries) {
        if (!entry.isDirectory())
            continue;
        const connectorPath = path.join(connectorsRoot, entry.name);
        const metaPath = path.join(connectorPath, "connector.json");
        try {
            const raw = await fs.readFile(metaPath, "utf8");
            const meta = JSON.parse(raw);
            if (!meta.id || !meta.name || !meta.category || !meta.icon) {
                continue;
            }
            const iconPath = path.join(connectorPath, meta.icon);
            const iconUri = webview.asWebviewUri(vscode.Uri.file(iconPath)).toString();
            const formPath = path.join(connectorPath, "form.json");
            const form = await loadConnectorForm(formPath);
            results.push({
                id: meta.id,
                name: meta.name,
                category: meta.category,
                iconUri,
                defaultPort: meta.defaultPort,
                form
            });
        }
        catch {
            continue;
        }
    }
    return results;
}
async function loadConnectorForm(formPath) {
    try {
        const raw = await fs.readFile(formPath, "utf8");
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.fields)) {
            return { fields: [] };
        }
        return parsed;
    }
    catch {
        return { fields: [] };
    }
}
async function saveConnectionToGlobalState(context, provider, data) {
    const key = "sprut.connections";
    const existing = context.globalState.get(key, []);
    const entry = {
        id: `${provider}-${Date.now()}`,
        provider,
        data,
        savedAt: new Date().toISOString()
    };
    await context.globalState.update(key, [...existing, entry]);
}
async function deleteConnectionFromGlobalState(context, connectionId) {
    const key = "sprut.connections";
    const existing = context.globalState.get(key, []);
    const updated = existing.filter((entry) => entry.id !== connectionId);
    await context.globalState.update(key, updated);
}
async function loadConnectorModule(handlerPath) {
    const requireFn = (0, module_1.createRequire)(__filename);
    return requireFn(handlerPath);
}
async function loadConnectorWebview(handlerPath, connection, payload, context) {
    const mod = await loadConnectorModule(handlerPath);
    if (!mod.getWebview) {
        throw new Error("Connector handler does not export getWebview()");
    }
    return mod.getWebview(connection, payload, context);
}
async function handleConnectorMessage(handlerPath, connection, payload, message, context) {
    const mod = await loadConnectorModule(handlerPath);
    if (!mod.handleMessage) {
        return undefined;
    }
    const result = await mod.handleMessage(connection, payload, message, context);
    return result || undefined;
}
async function handleConnectorTreeAction(handlerPath, connection, payload, action) {
    const mod = await loadConnectorModule(handlerPath);
    if (!mod.handleTreeAction) {
        return undefined;
    }
    const result = await mod.handleTreeAction(connection, payload, action);
    return result || undefined;
}
async function openConnectorPanel(handlerPath, connection, payload, title, context) {
    const panel = vscode.window.createWebviewPanel("sprutConnectorItem", title, vscode.ViewColumn.One, { enableScripts: true });
    const nonce = getNonce();
    const webviewBaseUri = panel.webview
        .asWebviewUri(vscode.Uri.file(context.extensionPath))
        .toString();
    const webview = await loadConnectorWebview(handlerPath, connection, payload, {
        nonce,
        cspSource: panel.webview.cspSource,
        webviewBaseUri
    });
    panel.title = webview.title || panel.title;
    panel.webview.html = webview.html;
    panel.webview.onDidReceiveMessage(async (message) => {
        const response = await handleConnectorMessage(handlerPath, connection, payload, message, {
            cspSource: panel.webview.cspSource
        });
        if (!response) {
            return;
        }
        if (response.html) {
            panel.webview.html = response.html;
        }
        if (response.title) {
            panel.title = response.title;
        }
        if (response.postMessage) {
            void panel.webview.postMessage(response.postMessage);
        }
        if (response.infoMessage) {
            void vscode.window.showInformationMessage(response.infoMessage);
        }
        if (response.warningMessage) {
            void vscode.window.showWarningMessage(response.warningMessage);
        }
        if (response.errorMessage) {
            void vscode.window.showErrorMessage(response.errorMessage);
        }
    }, undefined, context.subscriptions);
}
async function runConnectorTreeAction(item, action, provider, context) {
    if (!item?.connection || !item.actionHandlerPath) {
        void vscode.window.showWarningMessage("No handler for this item.");
        return;
    }
    const handlerPath = path.isAbsolute(item.actionHandlerPath)
        ? item.actionHandlerPath
        : path.join(context.extensionPath, "connectors", item.actionHandlerPath);
    const result = await handleConnectorTreeAction(handlerPath, item.connection, item.actionPayload, action);
    if (result?.open) {
        const openHandlerPath = path.isAbsolute(result.open.handler)
            ? result.open.handler
            : path.join(path.dirname(handlerPath), result.open.handler);
        await openConnectorPanel(openHandlerPath, item.connection, result.open.payload, result.open.title || "Connector", context);
    }
    if (result?.terminal) {
        const terminal = vscode.window.createTerminal({
            name: result.terminal.name || "Connector Console",
            shellPath: result.terminal.shellPath,
            shellArgs: result.terminal.shellArgs,
            cwd: result.terminal.cwd,
            env: result.terminal.env
        });
        terminal.show(true);
    }
    if (result?.refreshTree) {
        provider.refresh();
    }
    if (result?.infoMessage) {
        void vscode.window.showInformationMessage(result.infoMessage);
    }
    if (result?.warningMessage) {
        void vscode.window.showWarningMessage(result.warningMessage);
    }
    if (result?.errorMessage) {
        void vscode.window.showErrorMessage(result.errorMessage);
    }
}
//# sourceMappingURL=extension.js.map