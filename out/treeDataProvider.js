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
exports.SprutTreeDataProvider = exports.SprutItem = void 0;
const vscode = __importStar(require("vscode"));
const path = __importStar(require("path"));
const fs = __importStar(require("fs/promises"));
const module_1 = require("module");
const CONNECTIONS_KEY = "sprut.connections";
class SprutItem extends vscode.TreeItem {
    label;
    collapsibleState;
    children;
    contextValue;
    connectionId;
    providerId;
    connection;
    treeHandlerPath;
    treePayload;
    openHandlerPath;
    openPayload;
    openTitle;
    actionHandlerPath;
    actionPayload;
    constructor(label, collapsibleState, children = [], contextValue = "sprutItem", connectionId, providerId, connection, treeHandlerPath, treePayload) {
        super(label, collapsibleState);
        this.label = label;
        this.collapsibleState = collapsibleState;
        this.children = children;
        this.contextValue = contextValue;
        this.connectionId = connectionId;
        this.providerId = providerId;
        this.connection = connection;
        this.treeHandlerPath = treeHandlerPath;
        this.treePayload = treePayload;
    }
}
exports.SprutItem = SprutItem;
class SprutTreeDataProvider {
    context;
    _onDidChangeTreeData = new vscode.EventEmitter();
    onDidChangeTreeData = this._onDidChangeTreeData.event;
    constructor(context) {
        this.context = context;
    }
    getTreeItem(element) {
        return element;
    }
    async getChildren(element) {
        if (!element) {
            return this.buildTree();
        }
        if (element.connection && element.treeHandlerPath) {
            return this.getChildrenForConnection(element);
        }
        return element.children;
    }
    refresh() {
        this._onDidChangeTreeData.fire(undefined);
    }
    async buildTree() {
        const connections = this.context.globalState.get(CONNECTIONS_KEY, []);
        if (connections.length === 0) {
            return [this.createEmptyItem()];
        }
        const connectorIndex = await this.loadConnectorIndex();
        const root = { label: "root", children: new Map(), connections: [] };
        for (const conn of connections) {
            const groupPath = String(conn.data?.group || "").trim();
            const segments = groupPath
                .split("/")
                .map((segment) => segment.trim())
                .filter((segment) => segment.length > 0);
            let node = root;
            for (const segment of segments) {
                if (!node.children.has(segment)) {
                    node.children.set(segment, {
                        label: segment,
                        children: new Map(),
                        connections: []
                    });
                }
                node = node.children.get(segment);
            }
            node.connections.push(conn);
        }
        return this.nodeToItems(root, connectorIndex);
    }
    nodeToItems(node, connectorIndex) {
        const groupItems = Array.from(node.children.values())
            .sort((a, b) => a.label.localeCompare(b.label))
            .map((child) => {
            const children = this.nodeToItems(child, connectorIndex);
            return new SprutItem(child.label, vscode.TreeItemCollapsibleState.Collapsed, children, "sprutGroup");
        });
        const connectionItems = node.connections
            .sort((a, b) => a.provider.localeCompare(b.provider))
            .map((conn) => {
            const name = String(conn.data?.name || "").trim();
            const hostValue = String(conn.data?.host || "").trim();
            const label = name || hostValue || conn.provider;
            const entry = connectorIndex.get(conn.provider);
            const hasDelete = Boolean(entry?.itemActions?.some((action) => action.id === "delete"));
            const hasRefresh = Boolean(entry?.itemActions?.some((action) => action.id === "refresh"));
            const hasConsole = Boolean(entry?.itemActions?.some((action) => action.id === "console"));
            let contextValue = "sprutConnection";
            if (hasRefresh && hasDelete && hasConsole) {
                contextValue = "sprutConnectionRefreshDeleteConsole";
            }
            else if (hasRefresh && hasDelete) {
                contextValue = "sprutConnectionRefreshDelete";
            }
            else if (hasDelete) {
                contextValue = "sprutConnectionDelete";
            }
            else if (hasConsole) {
                contextValue = "sprutConnectionConsole";
            }
            const isExpandable = Boolean(entry?.tree?.expandable);
            const collapsibleState = isExpandable
                ? vscode.TreeItemCollapsibleState.Collapsed
                : vscode.TreeItemCollapsibleState.None;
            const item = new SprutItem(label, collapsibleState, [], contextValue, conn.id, conn.provider, conn, entry?.tree?.handler);
            if (entry?.iconPath) {
                item.iconPath = entry.iconPath;
            }
            if (entry?.actionsHandler) {
                item.actionHandlerPath = entry.actionsHandler;
                item.actionPayload = { scope: "connection" };
            }
            const hostInfo = hostValue ? `\nHost: ${hostValue}` : "";
            item.tooltip = `${conn.provider}${hostInfo}\nSaved: ${conn.savedAt}`;
            if (name && hostValue) {
                item.description = `${conn.provider} • ${hostValue}`;
            }
            else {
                item.description = conn.provider;
            }
            item.id = conn.id;
            return item;
        });
        return [...groupItems, ...connectionItems];
    }
    createEmptyItem() {
        const item = new SprutItem("No connections yet", vscode.TreeItemCollapsibleState.None, [], "sprutEmpty");
        item.description = "Click Add connection";
        return item;
    }
    async loadConnectorIndex() {
        const connectorsRoot = path.join(this.context.extensionPath, "connectors");
        let entries = [];
        try {
            entries = await fs.readdir(connectorsRoot, { withFileTypes: true });
        }
        catch {
            return new Map();
        }
        const index = new Map();
        for (const entry of entries) {
            if (!entry.isDirectory())
                continue;
            const connectorPath = path.join(connectorsRoot, entry.name);
            const metaPath = path.join(connectorPath, "connector.json");
            try {
                const raw = await fs.readFile(metaPath, "utf8");
                const meta = JSON.parse(raw);
                if (!meta.id || !meta.name) {
                    continue;
                }
                const iconPath = meta.icon ? vscode.Uri.file(path.join(connectorPath, meta.icon)) : undefined;
                const treeHandler = meta.tree?.handler
                    ? path.join(entry.name, meta.tree.handler)
                    : undefined;
                const actionsHandler = meta.actionsHandler
                    ? path.join(entry.name, meta.actionsHandler)
                    : undefined;
                index.set(meta.id, {
                    id: meta.id,
                    name: meta.name,
                    iconPath,
                    itemActions: meta.itemActions,
                    actionsHandler,
                    tree: meta.tree
                        ? {
                            expandable: meta.tree.expandable,
                            handler: treeHandler
                        }
                        : undefined
                });
            }
            catch {
                continue;
            }
        }
        return index;
    }
    async getChildrenForConnection(item) {
        if (!item.connection || !item.treeHandlerPath) {
            return [];
        }
        try {
            const { items, handlerDir } = await this.loadFromHandler(item.treeHandlerPath, item.connection, item.treePayload);
            return items.map((raw) => {
                const hasChildren = Boolean(raw.childrenHandler);
                const collapsibleState = raw.collapsibleState ??
                    (hasChildren ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
                const childHandlerPath = raw.childrenHandler
                    ? this.resolveHandlerPath(handlerDir, raw.childrenHandler)
                    : undefined;
                const child = new SprutItem(raw.label, collapsibleState, [], raw.contextValue ?? "sprutItem", item.connectionId, item.providerId, item.connection, childHandlerPath, raw.childrenPayload);
                if (raw.description) {
                    child.description = raw.description;
                }
                if (raw.tooltip) {
                    child.tooltip = raw.tooltip;
                }
                if (raw.iconPath) {
                    const resolvedIcon = path.isAbsolute(raw.iconPath)
                        ? raw.iconPath
                        : path.join(handlerDir, raw.iconPath);
                    const iconUri = vscode.Uri.file(resolvedIcon);
                    child.iconPath = { light: iconUri, dark: iconUri };
                }
                if (raw.openHandler) {
                    const openHandlerPath = this.resolveHandlerPath(handlerDir, raw.openHandler);
                    child.openHandlerPath = openHandlerPath;
                    child.openPayload = raw.openPayload;
                    child.openTitle = raw.openTitle;
                    child.command = {
                        command: "sprut.openConnectorItem",
                        title: raw.openTitle || "Open",
                        arguments: [child]
                    };
                }
                if (raw.actionHandler) {
                    child.actionHandlerPath = this.resolveHandlerPath(handlerDir, raw.actionHandler);
                    child.actionPayload = raw.actionPayload;
                }
                return child;
            });
        }
        catch (error) {
            const message = error instanceof Error ? error.message : "Connection failed";
            return [this.createErrorItem(message)];
        }
    }
    createErrorItem(message) {
        const item = new SprutItem(`Error: ${message}`, vscode.TreeItemCollapsibleState.None, [], "sprutError");
        item.tooltip = message;
        return item;
    }
    resolveHandlerPath(baseDir, handlerPath) {
        return path.isAbsolute(handlerPath) ? handlerPath : path.join(baseDir, handlerPath);
    }
    async loadFromHandler(handlerPath, connection, payload) {
        const resolved = path.isAbsolute(handlerPath)
            ? handlerPath
            : path.join(this.context.extensionPath, "connectors", handlerPath);
        const handlerDir = path.dirname(resolved);
        const requireFn = (0, module_1.createRequire)(__filename);
        const mod = requireFn(resolved);
        if (!mod || typeof mod.getChildren !== "function") {
            throw new Error("Connector handler does not export getChildren()");
        }
        const items = await mod.getChildren(connection, payload);
        return { items, handlerDir };
    }
}
exports.SprutTreeDataProvider = SprutTreeDataProvider;
//# sourceMappingURL=treeDataProvider.js.map