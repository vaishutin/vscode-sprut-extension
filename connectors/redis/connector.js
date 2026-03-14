const { createClient } = require("redis");

function parseDbIndex(dbValue) {
  if (!dbValue) return undefined;
  const match = String(dbValue).match(/db(\d+)/);
  const value = match ? Number(match[1]) : Number(dbValue);
  return Number.isFinite(value) ? value : undefined;
}

async function withRedisClient(connection, dbValue, fn) {
  const host = String(connection?.data?.host || "").trim();
  const portRaw = String(connection?.data?.port || "").trim();
  const port = portRaw ? Number(portRaw) : 6379;
  const username = String(connection?.data?.username || "").trim();
  const password = String(connection?.data?.password || "").trim();

  if (!host) {
    throw new Error("Missing host");
  }

  const client = createClient({
    socket: { host, port: Number.isFinite(port) ? port : 6379 },
    username: username || undefined,
    password: password || undefined
  });

  try {
    await client.connect();
    const dbIndex = parseDbIndex(dbValue);
    if (dbIndex !== undefined) {
      await client.select(dbIndex);
    }
    return await fn(client);
  } finally {
    try {
      await client.quit();
    } catch {
      // ignore
    }
  }
}

async function getChildren(connection, payload) {
  const dbValue = payload && payload.db ? payload.db : undefined;

  return withRedisClient(connection, dbValue, async (client) => {
    if (!dbValue) {
      const info = await client.info("keyspace");
      const items = [];

      const lines = String(info).split("\n");
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("db")) continue;

        const [db, rest] = trimmed.split(":");
        if (!db || !rest) continue;

        const parts = rest.split(",");
        const summary = {};
        for (const part of parts) {
          const [key, value] = part.split("=");
          if (key && value !== undefined) {
            summary[key] = value;
          }
        }

        const keys = summary.keys ? `keys=${summary.keys}` : "";
        const expires = summary.expires ? `expires=${summary.expires}` : "";
        const avgTtl = summary.avg_ttl ? `avg_ttl=${summary.avg_ttl}` : "";
        const description = [keys, expires, avgTtl].filter(Boolean).join(", ");

        items.push({
          label: db,
          description: description || "keyspace",
          contextValue: "sprutKeyspace",
          iconPath: "database.png",
          childrenHandler: "connector.js",
          childrenPayload: { db },
          actionHandler: "connector.js",
          actionPayload: { db }
        });
      }

      if (items.length === 0) {
        return [
          {
            label: "No keyspace",
            description: "No databases with keys",
            contextValue: "sprutRedisEmpty"
          }
        ];
      }

      return items;
    }

    const keys = [];
    let cursor = 0;
    const limit = 200;
    do {
      const result = await client.scan(cursor, { COUNT: 100 });
      cursor = Number(result.cursor);
      if (Array.isArray(result.keys)) {
        keys.push(...result.keys);
      } else if (Array.isArray(result)) {
        const [, batch] = result;
        keys.push(...batch);
      }
    } while (cursor !== 0 && keys.length < limit);

    if (keys.length === 0) {
      return [
        {
          label: "No keys",
          description: "Keyspace is empty",
          contextValue: "sprutRedisEmpty",
          iconPath: "key.svg"
        }
      ];
    }

    const keyList = keys.slice(0, limit);
    const types = await Promise.all(
      keyList.map(async (key) => {
        try {
          return await client.type(key);
        } catch {
          return "unknown";
        }
      })
    );

    return keyList.map((key, index) => ({
      label: key,
      description: types[index] || "unknown",
      contextValue: "sprutRedisKey",
      iconPath: "key.svg",
      openHandler: "connector.js",
      openPayload: { db: dbValue, key },
      openTitle: `Redis Key: ${key}`
    }));
  });
}

async function getWebview(connection, payload, context) {
  if (payload && payload.mode === "console") {
    const host = String(connection?.data?.host || "").trim() || "127.0.0.1";
    const portRaw = String(connection?.data?.port || "").trim();
    const port = portRaw ? Number(portRaw) : 6379;
    const html = buildRedisConsoleHtml(context, `${host}:${Number.isFinite(port) ? port : 6379}`);
    return { title: "Redis Console", html };
  }

  const key = payload && payload.key ? String(payload.key) : "";
  const dbValue = payload && payload.db ? payload.db : undefined;
  if (!key) {
    const empty = { name: "", ttl: "", type: "string", value: "", editableValue: true };
    const html = buildRedisKeyHtml(context, empty);
    return { title: "New Redis Key", html };
  }

  const data = await fetchRedisKeyData(connection, key, dbValue);
  const html = buildRedisKeyHtml(context, data);
  return { title: `Redis Key: ${data.name}`, html };
}

async function handleMessage(connection, payload, message) {
  if (!message || typeof message !== "object") {
    return undefined;
  }

  if (message.type === "redisConsoleInit") {
    try {
      const dbValue = payload && payload.db ? payload.db : undefined;
      const commands = await fetchRedisCommandList(connection, dbValue);
      return { postMessage: { type: "redisConsoleCommands", commands } };
    } catch (error) {
      const text = error instanceof Error ? error.message : "Failed to load commands";
      return { postMessage: { type: "redisConsoleCommands", commands: [], error: text } };
    }
  }

  if (message.type === "redisConsoleCommand") {
    const command = String(message.command || "").trim();
    if (!command) {
      return { postMessage: { type: "redisConsoleOutput", output: "" } };
    }
    try {
      const dbValue = payload && payload.db ? payload.db : undefined;
      const result = await executeRedisCommand(connection, dbValue, command);
      return { postMessage: { type: "redisConsoleOutput", output: result } };
    } catch (error) {
      const text = error instanceof Error ? error.message : "Command failed";
      return { postMessage: { type: "redisConsoleOutput", output: text, isError: true } };
    }
  }

  const action = message.action;
  const dbValue = payload && payload.db ? payload.db : undefined;
  const baseKey = payload && payload.key ? String(payload.key) : "";
  const currentKey = message.payload && message.payload.currentKey
    ? String(message.payload.currentKey)
    : baseKey;

  if (!action || !currentKey) {
    return undefined;
  }

  if (action === "refresh") {
    if (!currentKey) {
      return { warningMessage: "Key name is empty." };
    }
    try {
      const fresh = await fetchRedisKeyData(connection, currentKey, dbValue);
      return { postMessage: { type: "redisKeyUpdate", data: fresh } };
    } catch (error) {
      const text = error instanceof Error ? error.message : "Refresh failed";
      return { errorMessage: text };
    }
  }

  if (action === "save") {
    try {
      const result = await saveRedisKeyData(connection, currentKey, dbValue, message.payload || {});
      return {
        postMessage: { type: "redisKeyUpdate", data: result },
        infoMessage: "Key updated."
      };
    } catch (error) {
      const text = error instanceof Error ? error.message : "Save failed";
      return { errorMessage: text };
    }
  }

  return undefined;
}

async function handleTreeAction(connection, payload, action) {
  if (action === "refresh") {
    return { refreshTree: true };
  }

  if (action === "add") {
    return {
      open: {
        handler: "connector.js",
        payload: { db: payload && payload.db ? payload.db : undefined, key: "" },
        title: "New Redis Key"
      }
    };
  }

  if (action === "console") {
    return {
      open: {
        handler: "connector.js",
        payload: { mode: "console" },
        title: "Redis Console"
      }
    };
  }

  return undefined;
}

async function fetchRedisKeyData(connection, key, dbValue) {
  return withRedisClient(connection, dbValue, async (client) => {
    const type = await client.type(key);
    const ttlValue = await client.ttl(key);
    let value = "";

    if (type === "string") {
      const result = await client.get(key);
      value = result ?? "";
    } else if (type === "hash") {
      const hash = await client.hGetAll(key);
      value = JSON.stringify(hash, null, 2);
    } else if (type === "list") {
      const list = await client.lRange(key, 0, 100);
      value = list.join("\n");
    } else if (type === "set") {
      const set = await client.sMembers(key);
      value = set.join("\n");
    } else if (type === "zset") {
      const zset = await client.zRangeWithScores(key, 0, 100);
      value = zset.map((entry) => `${entry.value} ${entry.score}`).join("\n");
    }

    return {
      name: key,
      ttl: ttlValue >= 0 ? String(ttlValue) : "",
      type,
      value,
      editableValue: true
    };
  });
}

async function saveRedisKeyData(connection, currentKey, dbValue, payload) {
  return withRedisClient(connection, dbValue, async (client) => {
    let keyName = currentKey;
    const nextName = String(payload.name || "").trim();

    if (!keyName && !nextName) {
      throw new Error("Key name is required");
    }

    if (!keyName && nextName) {
      keyName = nextName;
    } else if (nextName && nextName !== currentKey) {
      await client.rename(currentKey, nextName);
      keyName = nextName;
    }

    const desiredType = String(payload.type || "").trim() || (await client.type(keyName));
    const currentType = await client.type(keyName);

    if (currentType !== "none" && desiredType && desiredType !== currentType) {
      await client.del(keyName);
    }

    const rawValue = payload.value ?? "";
    if (desiredType === "string") {
      await client.set(keyName, rawValue);
    } else if (desiredType === "hash") {
      let obj = {};
      try {
        obj = rawValue ? JSON.parse(rawValue) : {};
      } catch {
        throw new Error("Hash value must be valid JSON object");
      }
      if (obj && typeof obj === "object") {
        await client.hSet(keyName, obj);
      }
    } else if (desiredType === "list") {
      const items = String(rawValue)
        .split("\\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (items.length > 0) {
        await client.rPush(keyName, items);
      }
    } else if (desiredType === "set") {
      const items = String(rawValue)
        .split("\\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (items.length > 0) {
        await client.sAdd(keyName, items);
      }
    } else if (desiredType === "zset") {
      const items = String(rawValue)
        .split("\\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => {
          const [value, scoreRaw] = line.split(/\\s+/);
          const score = Number(scoreRaw);
          if (!value || !Number.isFinite(score)) {
            throw new Error("ZSet requires lines in format: value score");
          }
          return { value, score };
        });
      if (items.length > 0) {
        await client.zAdd(keyName, items);
      }
    }

    const ttlRaw = String(payload.ttl || "").trim();
    if (ttlRaw.length === 0) {
      await client.persist(keyName);
    } else {
      const ttl = Number(ttlRaw);
      if (Number.isFinite(ttl) && ttl >= 0) {
        await client.expire(keyName, ttl);
      }
    }

    return fetchRedisKeyData(connection, keyName, dbValue);
  });
}

function buildRedisKeyHtml(context, data) {
  const safeData = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${context.cspSource} https: data:; style-src ${context.cspSource} 'unsafe-inline'; script-src 'nonce-${context.nonce}';" />
  <title>Redis Key</title>
  <style>
    body {
      font-family: var(--vscode-font-family);
      margin: 0;
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      height: 100vh;
    }
    * { box-sizing: border-box; }
    .page {
      height: 100vh;
      display: grid;
      grid-template-rows: auto auto 1fr;
      gap: 12px;
      padding: 16px 20px 20px 20px;
    }
    .row {
      display: grid;
      gap: 12px;
      align-items: center;
    }
    .row.top {
      grid-template-columns: 1fr 160px;
    }
    .row.actions {
      display: flex;
      gap: 12px;
      align-items: center;
      flex-wrap: wrap;
    }
    .field {
      display: grid;
      gap: 6px;
    }
    .field.compact {
      min-width: 140px;
      max-width: 200px;
      width: 160px;
    }
    label {
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
    }
    input, textarea {
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border);
      border-radius: 4px;
      padding: 2px 2px;
      outline: none;
      font-family: var(--vscode-font-family);
    }
    textarea {
      width: 100%;
      height: 100%;
      resize: none;
      font-family: var(--vscode-editor-font-family);
    }
    input[readonly] {
      opacity: 0.8;
    }
    select {
      background: var(--vscode-dropdown-background);
      color: var(--vscode-dropdown-foreground);
      border: 1px solid var(--vscode-dropdown-border);
      border-radius: 4px;
      padding: 8px 10px;
      outline: none;
      width: 100%;
    }
    .btn {
      border: 1px solid transparent;
      border-radius: 4px;
      padding: 6px 14px;
      cursor: pointer;
      font-size: 12px;
      height: 34px;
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
  </style>
</head>
<body>
  <div class="page">
    <div class="row top">
      <div class="field">
        <input id="name" name="name" type="text" placeholder="Name" />
      </div>
      <div class="field">
        <input id="ttl" name="ttl" type="number" placeholder="TTL" />
      </div>
    </div>
    <div class="row actions">
      <div class="field compact">
        <input id="size" name="size" type="text" readonly />
      </div>
      <div class="field compact">
        <select id="type" name="type">
          <option value="string">String</option>
          <option value="hash">Hash</option>
          <option value="list">List</option>
          <option value="set">Set</option>
          <option value="zset">ZSet</option>
        </select>
      </div>
      <button class="btn secondary" id="refresh">Refresh</button>
      <button class="btn primary" id="save">Save</button>
    </div>
    <div class="field" style="height:100%;">
      <textarea id="value" name="value"></textarea>
    </div>
  </div>
  <script nonce="${context.nonce}">
    const vscode = acquireVsCodeApi();
    const data = ${safeData};

    const nameInput = document.getElementById("name");
    const ttlInput = document.getElementById("ttl");
    const typeInput = document.getElementById("type");
    const sizeInput = document.getElementById("size");
    const valueInput = document.getElementById("value");

    let currentKey = data.name || "";
    let rawValue = data.value || "";

    function byteSize(text) {
      try {
        return new TextEncoder().encode(text).length;
      } catch {
        return text.length;
      }
    }

    function formatValue(type, value) {
      if (!value) return "";
      if (type === "hash") {
        try {
          const parsed = typeof value === "string" ? JSON.parse(value) : value;
          return JSON.stringify(parsed, null, 2);
        } catch {
          return String(value);
        }
      }
      return String(value);
    }

    function applyData(payload) {
      nameInput.value = payload.name || "";
      ttlInput.value = payload.ttl || "";
      typeInput.value = payload.type || "string";
      rawValue = payload.value || "";
      valueInput.value = formatValue(typeInput.value, rawValue);
      valueInput.readOnly = !payload.editableValue;
      currentKey = payload.name || currentKey;
      sizeInput.value = "Size: " + byteSize(valueInput.value) + "B";
    }

    applyData(data);

    document.getElementById("refresh").addEventListener("click", (event) => {
      event.preventDefault();
      vscode.postMessage({ type: "redisKeyAction", action: "refresh", payload: { currentKey } });
    });

    document.getElementById("save").addEventListener("click", (event) => {
      event.preventDefault();
      vscode.postMessage({
        type: "redisKeyAction",
        action: "save",
        payload: {
          currentKey,
          name: nameInput.value,
          ttl: ttlInput.value,
          type: typeInput.value,
          value: valueInput.value
        }
      });
    });

    typeInput.addEventListener("change", () => {
      valueInput.value = formatValue(typeInput.value, rawValue || valueInput.value);
      sizeInput.value = "Size: " + byteSize(valueInput.value) + "B";
    });

    valueInput.addEventListener("input", () => {
      sizeInput.value = "Size: " + byteSize(valueInput.value) + "B";
    });

    window.addEventListener("message", (event) => {
      const message = event.data;
      if (message && message.type === "redisKeyUpdate") {
        applyData(message.data);
      }
    });
  </script>
</body>
</html>`;
}

function buildRedisConsoleHtml(context, label) {
  const xtermCss = `${context.webviewBaseUri}/node_modules/@xterm/xterm/css/xterm.css`;
  const xtermJs = `${context.webviewBaseUri}/node_modules/@xterm/xterm/lib/xterm.js`;
  const fitJs = `${context.webviewBaseUri}/node_modules/@xterm/addon-fit/lib/addon-fit.js`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${context.cspSource} https: data:; style-src ${context.cspSource} 'unsafe-inline'; font-src ${context.cspSource} data:; script-src 'nonce-${context.nonce}';" />
  <link rel="stylesheet" href="${xtermCss}" />
  <style>
    html, body {
      height: 100%;
      margin: 0;
      background: var(--vscode-editor-background);
    }
    #terminal {
      height: 100%;
      width: 100%;
    }
    .prompt-label {
      color: #22c55e;
    }
  </style>
</head>
<body>
  <div id="terminal"></div>
  <script nonce="${context.nonce}" src="${xtermJs}"></script>
  <script nonce="${context.nonce}" src="${fitJs}"></script>
  <script nonce="${context.nonce}">
    const vscode = acquireVsCodeApi();
    const term = new Terminal({
      cursorBlink: true,
      theme: {
        background: '#1e1e1e',
        foreground: '#d4d4d4'
      }
    });
    const fitAddon = new FitAddon.FitAddon();
    term.loadAddon(fitAddon);
    term.open(document.getElementById('terminal'));
    fitAddon.fit();

    let buffer = '';
    const promptLabel = ${JSON.stringify(label || 'redis')};
    let commands = [];
    const history = [];
    let historyIndex = -1;
    const prompt = () => term.write('\\x1b[32m' + promptLabel + '\\x1b[0m> ');
    prompt();

    vscode.postMessage({ type: 'redisConsoleInit' });

    term.onData((data) => {
      if (data === '\\t') {
        handleAutocomplete();
        return;
      }
      if (data === '\\r') {
        const command = buffer;
        buffer = '';
        if (command.trim().length > 0) {
          history.unshift(command);
        }
        historyIndex = -1;
        term.write('\\r\\n');
        vscode.postMessage({ type: 'redisConsoleCommand', command });
        return;
      }
      if (data === '\\u001B[A') {
        if (history.length > 0 && historyIndex < history.length - 1) {
          historyIndex += 1;
          replaceBuffer(history[historyIndex]);
        }
        return;
      }
      if (data === '\\u001B[B') {
        if (historyIndex > 0) {
          historyIndex -= 1;
          replaceBuffer(history[historyIndex]);
        } else if (historyIndex === 0) {
          historyIndex = -1;
          replaceBuffer('');
        }
        return;
      }
      if (data === '\\u007F') {
        if (buffer.length > 0) {
          buffer = buffer.slice(0, -1);
          term.write('\\b \\b');
        }
        return;
      }
      if (data.charCodeAt(0) < 32) {
        return;
      }
      buffer += data;
      term.write(data);
    });

    function handleAutocomplete() {
      if (!commands.length) {
        return;
      }
      const parts = buffer.split(/\\s+/);
      if (parts.length === 0) return;
      const last = parts[parts.length - 1];
      const upper = last.toUpperCase();
      const matches = commands.filter((cmd) => cmd.startsWith(upper));
      if (matches.length === 0) return;
      if (matches.length === 1) {
        const completion = matches[0];
        const suffix = completion.slice(last.length);
        buffer += suffix;
        term.write(suffix);
        return;
      }
      term.write('\\r\\n');
      term.writeln(matches.join('  '));
      prompt();
      term.write(buffer);
    }

    function replaceBuffer(next) {
      // Clear current line
      term.write('\\r');
      prompt();
      buffer = next;
      term.write(buffer);
    }

    function writeOutput(text) {
      if (!text) return;
      String(text).split(/\\r?\\n/).forEach((line) => term.writeln(line));
    }

    window.addEventListener('message', (event) => {
      const message = event.data;
      if (message && message.type === 'redisConsoleCommands') {
        commands = Array.isArray(message.commands)
          ? message.commands.map((cmd) => String(cmd).toUpperCase())
          : [];
        return;
      }
      if (message && message.type === 'redisConsoleOutput') {
        if (message.isError) {
          term.writeln('\\x1b[31m(ERROR)\\x1b[0m ' + (message.output || ''));
          prompt();
          return;
        }
        writeOutput(message.output || '');
        prompt();
      }
    });

    window.addEventListener('resize', () => fitAddon.fit());
  </script>
</body>
</html>`;
}

async function fetchRedisCommandList(connection, dbValue) {
  return withRedisClient(connection, dbValue, async (client) => {
    try {
      const result = await client.sendCommand(["COMMAND"]);
      if (Array.isArray(result)) {
        const commands = result
          .map((entry) => (Array.isArray(entry) ? entry[0] : undefined))
          .filter(Boolean)
          .map((name) => String(name).toUpperCase());
        if (commands.length > 0) {
          return commands.sort();
        }
      }
    } catch {
      // ignore
    }
    return [
      "GET",
      "SET",
      "DEL",
      "EXISTS",
      "KEYS",
      "SCAN",
      "HGET",
      "HSET",
      "HGETALL",
      "LPUSH",
      "RPUSH",
      "LRANGE",
      "SADD",
      "SMEMBERS",
      "ZADD",
      "ZRANGE",
      "TTL",
      "TYPE",
      "INFO",
      "PING"
    ];
  });
}

function parseCommandLine(input) {
  const args = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let escape = false;

  for (const char of input) {
    if (escape) {
      current += char;
      escape = false;
      continue;
    }
    if (char === '\\\\') {
      escape = true;
      continue;
    }
    if (inSingle) {
      if (char === "'") {
        inSingle = false;
      } else {
        current += char;
      }
      continue;
    }
    if (inDouble) {
      if (char === '"') {
        inDouble = false;
      } else {
        current += char;
      }
      continue;
    }
    if (char === "'") {
      inSingle = true;
      continue;
    }
    if (char === '"') {
      inDouble = true;
      continue;
    }
    if (char === ' ' || char === '\\t') {
      if (current.length > 0) {
        args.push(current);
        current = '';
      }
      continue;
    }
    current += char;
  }
  if (current.length > 0) {
    args.push(current);
  }
  return args;
}

async function executeRedisCommand(connection, dbValue, commandLine) {
  const args = parseCommandLine(commandLine);
  if (args.length === 0) {
    return '';
  }
  return withRedisClient(connection, dbValue, async (client) => {
    const result = await client.sendCommand(args);
    return formatRedisResult(result);
  });
}

function formatRedisResult(result) {
  if (result === null || result === undefined) {
    return '(nil)';
  }
  if (Buffer.isBuffer(result)) {
    return result.toString('utf8');
  }
  if (Array.isArray(result)) {
    return JSON.stringify(result, null, 2);
  }
  if (typeof result === 'object') {
    return JSON.stringify(result, null, 2);
  }
  return String(result);
}

module.exports = { getChildren, getWebview, handleMessage, handleTreeAction };
