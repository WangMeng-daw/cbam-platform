import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {readFileSync} from 'node:fs';
import type {Plugin} from 'vite';

// Pages is served across high-latency networks. Keep a single, self-contained
// app shell so that a stale HTML response can never reference removed chunks.
function pagesShell():Plugin {
 return {
  name:'cbam-pages-shell', apply:'build', enforce:'post',
  generateBundle:{order:'post', handler(_,bundle){
   const html=bundle['index.html'];
   if(!html || html.type!=='asset')return;
   const entries=Object.values(bundle).filter(x=>x.type==='chunk'&&x.isEntry);
   const entry=entries[0];
   if(entries.length!==1||entry.type!=='chunk'||entry.imports.length||entry.dynamicImports.length)return;
   const css=Object.values(bundle).find(x=>x.type==='asset'&&x.fileName.endsWith('.css'));
   if(!css||css.type!=='asset')return;
   const shim=readFileSync(new URL('./public/compat.js',import.meta.url),'utf8');
   const source=String(html.source);
   if(!source.includes(entry.fileName)||!source.includes(css.fileName))return;
   const embedded=source
    .replace('<script src="./compat.js"></script>',()=>'<script>'+shim+'</script>')
    .replace(/<script type="module"[^>]+src="[^"]+\.js"><\/script>/,()=>'<script type="module">'+entry.code.replace(/<\/script/gi,'<\\/script')+'</script>')
    .replace(/<link rel="stylesheet"[^>]+href="[^"]+\.css">/,()=>'<style>'+css.source+'</style>');
   if(embedded.includes(entry.fileName)||embedded.includes(css.fileName))return;
   html.source=embedded;
   delete bundle[entry.fileName];
   delete bundle[css.fileName];
  }}
 };
}
export default defineConfig({
 base:'/cbam-platform/',
 plugins:[react(),pagesShell()],
 build:{outDir:'docs',emptyOutDir:true,target:['chrome90','edge90','firefox88','safari14','ios13'],cssTarget:['chrome90','edge90','firefox88','safari14','ios13']},
 server:{port:5186,strictPort:true},
 preview:{port:5186,strictPort:true}
});
