import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router';
import { buildAtlas } from './sprite-atlas.ts';
import { BANNER } from './src/components/TestnetBanner.tsx';
import { HeroCopy } from './src/landing/HeroCopy.tsx';

/**
 * Keep @forkfall/art's embedded Poncho artwork (base64 JPEGs) out of the bundle: the web app loads the same pictures
 * as lazily fetched WebP files (src/assets/poncho, `pnpm art:poncho-web`).
 */
function ponchoImagesAsFiles(): Plugin {
  const stub = fileURLToPath(new URL('./src/lib/ponchoImages.web.ts', import.meta.url));
  return {
    name: 'forkfall:poncho-images-as-files',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === './ponchoImages.ts' && importer && /packages[\\/]art[\\/]src[\\/]/.test(importer)) return stub;
    },
  };
}

/**
 * `virtual:forkfall-sprites`: the card sprite atlas (sprite-atlas.ts), built once per build. The PNG is emitted as a
 * hashed asset (inlined as a data URI in dev); the module exports its URL, grid and each card's cell.
 */
function spriteAtlas(): Plugin {
  const ID = 'virtual:forkfall-sprites', RESOLVED = '\0' + ID;
  let dev = false;
  return {
    name: 'forkfall:sprite-atlas',
    configResolved(c) { dev = c.command === 'serve'; },
    resolveId(source) { if (source === ID) return RESOLVED; },
    load(id) {
      if (id !== RESOLVED) return;
      const a = buildAtlas();
      const url = dev
        ? JSON.stringify(`data:image/png;base64,${a.png.toString('base64')}`)
        : `import.meta.ROLLUP_FILE_URL_${this.emitFile({ type: 'asset', name: 'sprites.png', source: a.png })}`;
      return `export default { url: ${url}, cols: ${a.cols}, rows: ${a.rows}, cell: ${a.cell}, pad: ${a.pad}, index: ${JSON.stringify(a.index)} };`;
    },
  };
}

/**
 * Every page is its own chunk, which would only be asked for once the main bundle has run. A few bytes of inline script
 * start those downloads with the main bundle, by path. `/` is exact, the others are prefixes. On light.html, `/` for
 * someone with a wallet here is the full app instead (needsFullApp in src/lib/boot.ts).
 */
function routeModulePreload(pages: { full: Record<string, string>; light: Record<string, string>; fullEntry: string }): Plugin {
  return {
    name: 'forkfall:route-modulepreload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return;
        /** The chunk of a source module and everything it imports, with their stylesheets. */
        const filesOf = (mod: string) => {
          const files = new Set<string>();
          const walk = (f: string) => {
            const c = bundle[f];
            if (files.has(f) || c?.type !== 'chunk') return;
            files.add(f);
            c.viteMetadata?.importedCss.forEach((css) => files.add(css));
            c.imports.forEach(walk);
          };
          const entry = Object.values(bundle).find((c) => c.type === 'chunk' && (c.facadeModuleId?.endsWith(mod) || c.moduleIds.some((id) => id.endsWith(mod))));
          if (entry) walk(entry.fileName);
          return [...files];
        };
        const light = ctx.filename.endsWith('light.html');
        const map = Object.fromEntries(Object.entries(light ? pages.light : pages.full).map(([k, mod]) => [k, filesOf(mod)]));
        // The one image every page shows: all pixel sprites (sprite-atlas.ts), otherwise only found once the CSS applies.
        const sprites = Object.keys(bundle).find((f) => /sprites-[^/]*\.png$/.test(f));
        if (light) map.wallet = filesOf(pages.fullEntry);
        const wallet = light ? `if(p==='/'&&(${HAS_WALLET})())p='wallet';` : '';
        const js = `(function(m){var p=location.pathname;${wallet}for(var k in m)if(k==='/'?p===k:p.indexOf(k)===0)m[k].forEach(function(f){var l=document.createElement('link');if(/css$/.test(f)){l.rel='preload';l.as='style'}else l.rel='modulepreload';l.crossOrigin='';l.href='/'+f;document.head.appendChild(l)})})(${JSON.stringify(map)})`;
        // Before the stylesheet: an inline script after a <link rel=stylesheet> waits for the CSS to download, which
        // held these preloads back by a whole round trip. (Not head-prepend: <meta charset> must stay in the first 1 KB.)
        const at = html.search(/<link rel="stylesheet"/);
        const tag = `${sprites ? `<link rel="preload" href="/${sprites}" as="image" />\n    ` : ''}<script>${js}</script>\n    `;
        return at < 0 ? html.replace('</head>', `${tag}</head>`) : html.slice(0, at) + tag + html.slice(at);
      },
    },
  };
}

/**
 * The landing page's first paint: its header, title, sentence and buttons as plain HTML in light.html, shown at `/`
 * before any script has loaded (the links work already). The same component then takes over in the same place.
 */
function landingFirstPaint(): Plugin {
  return {
    name: 'forkfall:landing-first-paint',
    transformIndexHtml(html, ctx) {
      if (!ctx.filename.endsWith('light.html')) return;
      const hero = renderToStaticMarkup(createElement(StaticRouter, { location: '/' }, createElement(HeroCopy)));
      const page = `<div class="testnet-banner">${BANNER}</div><header class="header header-over"><div class="spacer" style="height:44px"></div></header><main><section class="hero">${hero}</section></main>`;
      return html.replace(/<!-- landing:.*?-->/, `<template id="landing">${page}</template>
  <script>if (location.pathname === '/' && !(${HAS_WALLET})()) document.getElementById('root').replaceChildren(document.getElementById('landing').content)</script>`);
    },
  };
}

/** needsFullApp of src/lib/boot.ts, for inline scripts: someone with a wallet here, or about to connect one. */
const HAS_WALLET = `function(){try{return/[?&]connect/.test(location.search)||Object.keys(localStorage).some(function(k){return k.indexOf('forkfall.session.')===0||k==='wagmi.recentConnectorId'})}catch(e){return false}}`;

export default defineConfig({
  plugins: [
    ponchoImagesAsFiles(), spriteAtlas(), react(), landingFirstPaint(),
    routeModulePreload({
      full: { '/match/': 'src/pages/Match.tsx', '/challenge/': 'src/pages/Challenge.tsx', '/play': 'src/pages/Play.tsx' },
      light: { '/': 'src/pages/Landing.tsx', '/learn/': 'src/pages/Learn.tsx', '/run': 'src/pages/Run.tsx', '/puzzle': 'src/pages/Puzzle.tsx' },
      fullEntry: 'src/main.tsx',
    }),
  ],
  server: { port: 5173, proxy: { '/v1': { target: 'http://localhost:8787', ws: true } } },
  build: {
    outDir: 'dist',
    target: 'es2022',
    // Wallet SDKs are split out and only load on connect; keep the warning for anything else that grows.
    chunkSizeWarningLimit: 600,
    // light.html: the landing page, lessons, Fork Run and the puzzle load without the wallet stack (src/light.tsx).
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), light: fileURLToPath(new URL('./light.html', import.meta.url)) } },
  },
});
