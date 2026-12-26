Submeteu o sitemap, mas o Search Console continua a mostrar páginas como «Crawled – currently not indexed» ou «Discovered – currently not indexed»? O Webmaster Tools pede a indexação dessas páginas e valida a correção enquanto se dedica a outra coisa. Também adiciona e verifica sites em massa, submete sitemaps, transfere domínios para a Cloudflare e muda os respetivos servidores de nomes na Namecheap.

Uma só barra lateral para o trabalho em massa nas consolas de webmaster que, de outra forma, exige horas de cliques. Neste momento funciona no Google Search Console; o Bing Webmaster Tools e o Yandex.Webmaster estão planeados.

**GOOGLE SEARCH CONSOLE**

- Pedido de indexação para as páginas que a Google ignorou. Abra a página do motivo no relatório «Page indexing» e prima «URLs from the reason page». A extensão clica em «Request indexing» para cada URL no separador do Search Console que tem aberto, a um ritmo humano, faz uma pausa ao atingir a quota diária da Google e, no fim, prime «Validate fix». Também pode usar uma lista colada, um ficheiro, um sitemap ou uma exportação do Search Console.
- Verificação da lista antes do pedido. A tabela do motivo guarda aquilo de que a Google se lembra, não o que o site serve hoje: muitas vezes um redirecionamento, um 404, uma página com noindex ou com a canónica noutro endereço, um host que já não resolve. «Check URLs» consulta cada página a partir do seu navegador e assinala as que a Google rejeitaria; «Remove from the list» retira-as da tarefa, para que a quota diária vá para páginas que podem ser indexadas.
- Sitemaps em massa. Submete um sitemap para cada site a partir de um único modelo de endereço e mostra a resposta do Search Console.
- Adicionar e verificar sites em massa. Cole uma lista de domínios: a extensão adiciona-os como propriedades do Search Console e confirma que é o proprietário através de um registo TXT no DNS. Com a Cloudflare, cria ela própria o registo e aguarda até a Google o detetar; com qualquer outro fornecedor de DNS, mostra o registo que deve adicionar manualmente.

**CLOUDFLARE E NAMECHEAP**

- Zonas e registos da Cloudflare. Opcionalmente, adiciona os domínios à Cloudflare juntamente com os registos do site.
- Servidores de nomes na Namecheap. Com uma chave de API da Namecheap, a mesma tarefa muda os servidores de nomes dos domínios para a Cloudflare. Primeiro, copia os registos DNS de cada domínio da Namecheap para a nova zona, para que o site e o e-mail continuem a funcionar. Um domínio cujos registos não possam ser todos copiados (redirecionamentos de URL, reencaminhamento de e-mail da Namecheap) fica como está, e o histórico da tarefa indica porquê.
- Procurar. Uma tabela com todos os domínios que as suas ligações à Cloudflare e à Namecheap conseguem ver: em que conta está cada um, o estado e os servidores de nomes. Escreva para filtrar ou cole uma lista de domínios; abra uma zona no painel da Cloudflare com um clique; exporte para CSV.

**COFRE DE CREDENCIAIS**

- Guarde o nome de utilizador, a palavra-passe e o segredo 2FA de cada conta Google, Cloudflare e Namecheap junto da respetiva ligação, e obtenha o código 2FA atual com um clique.
- Encriptado no seu navegador com uma palavra-passe mestra (AES-256-GCM, chave derivada com Argon2id). Bloqueia-se automaticamente ao fim do tempo que escolher e quando o navegador é reiniciado.

**TAREFAS**

- As tarefas correm em segundo plano, sobrevivem ao reinício do navegador, podem ser pausadas, retomadas e exportadas para CSV.
- O ícone na barra de ferramentas indica quando uma tarefa precisa de si.
- Várias contas Google e ligações à Cloudflare e à Namecheap lado a lado; cada tarefa sabe a quem pertence.
- Um ficheiro de cópia de segurança encriptado transfere as suas ligações à Cloudflare e à Namecheap, as definições e o cofre para outro navegador.

A extensão não indexa nada por si própria e não consegue obrigar a Google a indexar uma página: quem decide é a Google. Poupa-lhe os cliques rotineiros.

**O QUE SE SEGUE**

Planeado, sem datas: Bing Webmaster Tools e IndexNow, Yandex.Webmaster, remoção de URLs em massa, mais registadores, Bunny DNS. O roteiro e um espaço para as suas ideias: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**IDIOMAS DA INTERFACE**

Inglês e russo. Estão planeados mais idiomas.

**PRIVACIDADE**

Sem análises, sem telemetria, nada guardado num servidor. Os pedidos vão do seu navegador para a Google, a Cloudflare e a Namecheap com as suas próprias contas. Apenas o início de sessão com o cliente Google integrado passa pelo servidor de autenticação auth.webmaster.software, que não guarda nada. Política de privacidade: [webmaster.software/privacy](https://webmaster.software/privacy/)

Código aberto (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Guias: [webmaster.software/guides](https://webmaster.software/guides/)
