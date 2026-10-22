import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Vite stays on loopback. The proxy supplies the backend's own loopback origin;
// Vite's origin check blocks requests from untrusted browser origins first.
const proxy={target:'http://127.0.0.1:4325',changeOrigin:true,configure(server){server.on('proxyReq',(proxyRequest,request)=>{if(request.headers.origin==='http://127.0.0.1:5173'||request.headers.origin==='http://localhost:5173')proxyRequest.setHeader('origin','http://127.0.0.1:4325');});}};
export default defineConfig({plugins:[react()],build:{outDir:'dist/web',emptyOutDir:true},server:{host:'127.0.0.1',port:5173,strictPort:true,allowedHosts:['localhost'],proxy:{'/api':proxy,'/downloads':proxy}}});
