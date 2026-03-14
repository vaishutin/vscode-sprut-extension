# VSCode Sprut Extension

Минимальный скелет расширения VS Code с иконкой в Activity Bar и Tree View.

## Запуск и тестирование

1. Установить зависимости:

```bash
npm install
```

2. Скомпилировать TypeScript:

```bash
npm run compile
```

3. Запуск в режиме разработки:
- Откройте проект в VS Code
- Нажмите `F5` (конфигурация `Run Extension`)
- Откроется новое окно Extension Host
- В Activity Bar появится иконка `Sprut`, внутри — дерево `Sprut Tree`

Альтернатива через CLI:

```bash
code --extensionDevelopmentPath=.
```
