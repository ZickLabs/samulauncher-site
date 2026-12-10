# SamuLauncher — código-fonte

Código do aplicativo SamuLauncher (Electron), versão **1.1.1**.

Esta pasta corresponde ao conteúdo distribuído dentro de `resources/app.asar` no
instalador. Os scripts internos de empacotamento e a suíte de testes não fazem
parte do pacote publicado.

## Rodar a partir do código

Requisitos: [Node.js](https://nodejs.org/) 18 ou superior e Windows.

```powershell
cd source
npm install
npm start
```

## Gerar o instalador

```powershell
npm install
npm run dist
```

O instalador NSIS é gerado em `dist/`. Também existe `npm run dist-portable`
para gerar a versão portátil.

## Estrutura

```
source/
├── package.json          # metadados do app e configuração do electron-builder
├── assets/icon.ico       # ícone usado no build
└── src/
    ├── main.js           # processo principal do Electron (janela, IPC, pastas)
    ├── preload.js        # ponte segura entre main e renderer
    ├── core/             # regras do launcher, sem interface
    │   ├── accounts.js   # perfis locais (nick + UUID + skin)
    │   ├── download.js   # download com progresso e retomada
    │   ├── installer.js  # instalação de versões do Minecraft
    │   ├── instances.js  # instâncias isoladas (saves, mods, configs)
    │   ├── java.js       # detecção/instalação do Java (Adoptium)
    │   ├── launch.js     # montagem da linha de comando e execução
    │   ├── libs.js       # bibliotecas e classpath
    │   ├── loaders.js    # Fabric, Forge, NeoForge e Quilt
    │   ├── mods.js       # Modrinth e CurseForge
    │   ├── platform.js   # regras de sistema operacional
    │   ├── resolution.js # resolução de janela recomendada
    │   ├── skins.js      # skins locais
    │   ├── skin-server.js# servidor local de skins (authlib-injector)
    │   ├── versions.js   # manifesto de versões da Mojang
    │   └── zip.js        # leitura/extração de ZIP sem dependências
    └── renderer/         # interface (HTML, CSS e JS puros)
        ├── index.html
        ├── app.js
        ├── style.css
        ├── skin3d.js
        └── skin3d.css
```

## Onde ficam os dados do usuário

Configurações, instâncias e perfis ficam em `%APPDATA%\.samulauncher`.
O caminho das instalações pode ser alterado em **Configurações → Pastas**.

## Licença

MIT — veja o arquivo [`LICENSE`](../LICENSE) na raiz do repositório.
