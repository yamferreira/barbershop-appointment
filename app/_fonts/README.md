# Fontes

Servidas pelo próprio site com `next/font/local` (`app/layout.tsx`): o build
não baixa nada da internet. Só o subconjunto latino (inclui os acentos do
português) e só os pesos usados.

| Arquivo                             | Fonte                                       | Uso                                 | Origem                                                  |
| ----------------------------------- | ------------------------------------------- | ----------------------------------- | ------------------------------------------------------- |
| `inter/inter-latin-variable.woff2`  | Inter 4.001, variável (eixo `wght` 100–900) | Texto do site (`font-sans`)         | Google Fonts, `Inter:wght@100..900`, subconjunto latino |
| `fraunces/fraunces-latin-700.woff2` | Fraunces 1.000, 700                         | Títulos (`font-display`)            | Google Fonts, `Fraunces:wght@700`, subconjunto latino   |
| `cinzel/cinzel-latin-600.woff2`     | Cinzel 2.000, 600                           | Só o "NOBRE" da logo (`font-brand`) | Google Fonts, `Cinzel:wght@600`, subconjunto latino     |

As três são licenciadas sob a SIL Open Font License 1.1; o texto de cada
licença está no `OFL.txt` da pasta da fonte.

Para usar outro peso, adicione o arquivo e declare em `app/layout.tsx`. A
Fraunces é estática: um título em `font-semibold` (600) é desenhado com a 700.
