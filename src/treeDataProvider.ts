import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs/promises";
import type { Dirent } from "fs";
import { createRequire } from "module";

const CONNECTIONS_KEY = "sprut.connections";

type SavedConnection = {
  id: string;
  provider: string;
  data: Record<string, string>;
  savedAt: string;
};

type ConnectorMeta = {
  id: string;
  name: string;
  category: string;
  icon: string;
  itemActions?: { id: string }[];
  actionsHandler?: string;
  tree?: {
    expandable?: boolean;
    handler?: string;
  };
};

type ConnectorIndexEntry = {
  id: string;
  name: string;
  iconPath?: vscode.Uri;
  itemActions?: { id: string }[];
  actionsHandler?: string;
  tree?: {
    expandable?: boolean;
    handler?: string;
  };
};

type GroupNode = {
  label: string;
  children: Map<string, GroupNode>;
  connections: SavedConnection[];
};

export class SprutItem extends vscode.TreeItem {
  openHandlerPath?: string;
  openPayload?: Record<string, unknown>;
  openTitle?: string;
  actionHandlerPath?: string;
  actionPayload?: Record<string, unknown>;

  constructor(
    public readonly label: string,
    public readonly collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly children: SprutItem[] = [],
    public readonly contextValue: string = "sprutItem",
    public readonly connectionId?: string,
    public readonly providerId?: string,
    public readonly connection?: SavedConnection,
    public readonly treeHandlerPath?: string,
    public readonly treePayload?: Record<string, unknown>
  ) {
    super(label, collapsibleState);
  }
}

export class SprutTreeDataProvider implements vscode.TreeDataProvider<SprutItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<SprutItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private readonly context: vscode.ExtensionContext) {}

  getTreeItem(element: SprutItem): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: SprutItem): Promise<SprutItem[]> {
    if (!element) {
      return this.buildTree();
    }
    if (element.connection && element.treeHandlerPath) {
      return this.getChildrenForConnection(element);
    }
    return element.children;
  }

  refresh(): void {
    this._onDidChangeTreeData.fire(undefined);
  }

  private async buildTree(): Promise<SprutItem[]> {
    const connections = this.context.globalState.get<SavedConnection[]>(CONNECTIONS_KEY, []);
    if (connections.length === 0) {
      return [this.createEmptyItem()];
    }

    const connectorIndex = await this.loadConnectorIndex();
    const root: GroupNode = { label: "root", children: new Map(), connections: [] };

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
        node = node.children.get(segment)!;
      }
      node.connections.push(conn);
    }

    return this.nodeToItems(root, connectorIndex);
  }

  private nodeToItems(node: GroupNode, connectorIndex: Map<string, ConnectorIndexEntry>): SprutItem[] {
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
        } else if (hasRefresh && hasDelete) {
          contextValue = "sprutConnectionRefreshDelete";
        } else if (hasDelete) {
          contextValue = "sprutConnectionDelete";
        } else if (hasConsole) {
          contextValue = "sprutConnectionConsole";
        }
        const isExpandable = Boolean(entry?.tree?.expandable);
        const collapsibleState = isExpandable
          ? vscode.TreeItemCollapsibleState.Collapsed
          : vscode.TreeItemCollapsibleState.None;
        const item = new SprutItem(
          label,
          collapsibleState,
          [],
          contextValue,
          conn.id,
          conn.provider,
          conn,
          entry?.tree?.handler
        );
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
        } else {
          item.description = conn.provider;
        }
        item.id = conn.id;
        return item;
      });

    return [...groupItems, ...connectionItems];
  }

  private createEmptyItem(): SprutItem {
    const item = new SprutItem("No connections yet", vscode.TreeItemCollapsibleState.None, [], "sprutEmpty");
    item.description = "Click Add connection";
    return item;
  }

  private async loadConnectorIndex(): Promise<Map<string, ConnectorIndexEntry>> {
    const connectorsRoot = path.join(this.context.extensionPath, "connectors");
    let entries: Dirent[] = [];

    try {
      entries = await fs.readdir(connectorsRoot, { withFileTypes: true });
    } catch {
      return new Map();
    }

    const index = new Map<string, ConnectorIndexEntry>();

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const connectorPath = path.join(connectorsRoot, entry.name);
      const metaPath = path.join(connectorPath, "connector.json");

      try {
        const raw = await fs.readFile(metaPath, "utf8");
        const meta = JSON.parse(raw) as ConnectorMeta;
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
      } catch {
        continue;
      }
    }

    return index;
  }

  private async getChildrenForConnection(item: SprutItem): Promise<SprutItem[]> {
    if (!item.connection || !item.treeHandlerPath) {
      return [];
    }

    try {
      const { items, handlerDir } = await this.loadFromHandler(
        item.treeHandlerPath,
        item.connection,
        item.treePayload
      );
      return items.map((raw) => {
        const hasChildren = Boolean(raw.childrenHandler);
        const collapsibleState =
          raw.collapsibleState ??
          (hasChildren ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
        const childHandlerPath = raw.childrenHandler
          ? this.resolveHandlerPath(handlerDir, raw.childrenHandler)
          : undefined;
        const child = new SprutItem(
          raw.label,
          collapsibleState,
          [],
          raw.contextValue ?? "sprutItem",
          item.connectionId,
          item.providerId,
          item.connection,
          childHandlerPath,
          raw.childrenPayload
        );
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
    } catch (error) {
      const message = error instanceof Error ? error.message : "Connection failed";
      return [this.createErrorItem(message)];
    }
  }

  private createErrorItem(message: string): SprutItem {
    const item = new SprutItem(`Error: ${message}`, vscode.TreeItemCollapsibleState.None, [], "sprutError");
    item.tooltip = message;
    return item;
  }

  private resolveHandlerPath(baseDir: string, handlerPath: string): string {
    return path.isAbsolute(handlerPath) ? handlerPath : path.join(baseDir, handlerPath);
  }

  private async loadFromHandler(
    handlerPath: string,
    connection: SavedConnection,
    payload?: Record<string, unknown>
  ): Promise<{
    items: {
      label: string;
      description?: string;
      tooltip?: string;
      contextValue?: string;
      collapsibleState?: vscode.TreeItemCollapsibleState;
      iconPath?: string;
      childrenHandler?: string;
      childrenPayload?: Record<string, unknown>;
      openHandler?: string;
      openPayload?: Record<string, unknown>;
      openTitle?: string;
      actionHandler?: string;
      actionPayload?: Record<string, unknown>;
    }[];
    handlerDir: string;
  }> {
    const resolved = path.isAbsolute(handlerPath)
      ? handlerPath
      : path.join(this.context.extensionPath, "connectors", handlerPath);
    const handlerDir = path.dirname(resolved);

    const requireFn = createRequire(__filename);
    const mod = requireFn(resolved) as {
      getChildren?: (
        connection: SavedConnection,
        payload?: Record<string, unknown>
      ) => Promise<
        {
          label: string;
          description?: string;
          tooltip?: string;
          contextValue?: string;
          collapsibleState?: vscode.TreeItemCollapsibleState;
          iconPath?: string;
          childrenHandler?: string;
          childrenPayload?: Record<string, unknown>;
          openHandler?: string;
          openPayload?: Record<string, unknown>;
          openTitle?: string;
          actionHandler?: string;
          actionPayload?: Record<string, unknown>;
        }[]
      >;
    };

    if (!mod || typeof mod.getChildren !== "function") {
      throw new Error("Connector handler does not export getChildren()");
    }

    const items = await mod.getChildren(connection, payload);
    return { items, handlerDir };
  }
}
