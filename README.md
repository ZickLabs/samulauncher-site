# SamuLauncher — site de download

Site estático (HTML, CSS e JavaScript puros) que serve como página oficial de download do **SamuLauncher 1.1.1**.

## Estrutura

```
.
├── index.html              # página principal
├── 404.html                # página de erro
├── favicon.ico
├── site.webmanifest
├── robots.txt
├── sitemap.xml
├── .nojekyll
└── assets
    ├── css/styles.css
    ├── js/main.js
    └── img/
        ├── logo-640.webp   # logo do hero
        ├── logo-640.png    # fallback
        ├── logo-112.png    # marca do header/rodapé
        ├── icon-192.png
        ├── icon-512.png
        ├── apple-touch-icon.png
        ├── favicon-32.png
        └── og-image.jpg    # imagem de compartilhamento
```

## Download

O instalador fica anexado em uma release do GitHub:

<https://github.com/ZickLabs/samulauncher-site/releases/download/v1.1.1/SamuLauncher-Setup-1.1.1.exe>

| Campo     | Valor                                                              |
| --------- | ------------------------------------------------------------------ |
| Versão    | 1.1.1                                                              |
| Tamanho   | 82.856.189 bytes (79,0 MB)                                         |
| SHA-256   | `F98B2D26C8CBE73B6FF252264743AE250B0C8725CEDD940A66FDDBDE0F90A841` |

Para publicar uma nova versão, crie uma release com a tag `vX.Y.Z` e envie o novo
instalador. Depois atualize a URL, o tamanho, a data e o hash em `index.html`.

## Rodar localmente

```powershell
# Python
python -m http.server 8080

# ou Node
npx serve .
```

Depois abra <http://localhost:8080>.

## Publicação

O site é publicado pelo GitHub Pages a partir da branch `main` (raiz do repositório):

<https://zicklabs.github.io/samulauncher-site/>

## Créditos

Ícone e launcher: Samu. Site não afiliado à Mojang Studios ou à Microsoft.
