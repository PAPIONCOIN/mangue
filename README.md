# MANGUE

A página institucional está em `mangue.com.br`. A prévia da loja está em `loja.mangue.com.br`, com painel administrativo em `loja.mangue.com.br/admin`. As regras dos domínios ficam em `vercel.json`.

`npm ci` instala as dependências. `npm run build` prepara `public/`. A função da loja fica em `api/shop.mjs`.

O painel usa `MANGUE_ADMIN_SECRET`, definido como Secret de Production na Vercel. O catálogo e as fotos usam um Blob privado conectado ao projeto. A loja apresenta dados de demonstração até a primeira alteração do catálogo.

Preço, estoque e frete são calculados no servidor. Para usar o ambiente de teste dos provedores, defina `MANGUE_MP_TEST_ACCESS_TOKEN` para o Mercado Pago e `MANGUE_MELHOR_ENVIO_TEST_TOKEN` e `MANGUE_ORIGIN_CEP` para o Melhor Envio. A prévia informa quando usa pagamento ou frete demonstrativos.
