Você enviou o sitemap, mas o Search Console ainda mostra páginas como “Rastreada, mas ainda não indexada” ou “Detectada, mas não indexada no momento”? O Webmaster Tools solicita a indexação delas e valida a correção enquanto você faz outra coisa. Ele também adiciona e verifica sites em massa, envia sitemaps, move domínios para o Cloudflare e troca os nameservers deles na Namecheap.

Um painel lateral para o trabalho em massa nos consoles de webmaster que, de outro modo, leva horas de cliques. Hoje ele funciona no Google Search Console; Bing Webmaster Tools e Yandex.Webmaster estão nos planos.

**GOOGLE SEARCH CONSOLE**

- Solicitação de indexação para as páginas que o Google deixou de fora. Abra a página do motivo no relatório “Indexação de páginas” e clique em “URLs from the reason page”. A extensão clica em “Solicitar indexação” para cada URL na aba aberta do Search Console, em ritmo humano, pausa ao atingir a cota diária do Google e, no final, clica em “Validar a correção”. Também funcionam uma lista colada, um arquivo, um sitemap ou uma exportação do Search Console.
- Verificação da lista antes da solicitação. A tabela do motivo guarda o que o Google lembra, não o que o site entrega hoje: muitas vezes um redirecionamento, um 404, uma página com noindex ou com a canônica em outro endereço, um host que não resolve mais. “Check URLs” consulta cada página a partir do seu navegador e marca as que o Google rejeitaria; “Remove from the list” as retira da tarefa, para que a cota diária vá para páginas que podem ser indexadas.
- Sitemaps em massa. Envia um sitemap para cada site a partir de um único modelo de endereço e mostra o que o Search Console responde.
- Adicionar e verificar sites em massa. Cole uma lista de domínios: a extensão os adiciona como propriedades do Search Console e confirma que você é o proprietário com um registro TXT no DNS. Com o Cloudflare, ela mesma cria o registro e espera até o Google enxergá-lo; com qualquer outro provedor de DNS, mostra o registro para você adicionar manualmente.

**CLOUDFLARE E NAMECHEAP**

- Zonas e registros do Cloudflare. Opcionalmente, adiciona os domínios ao Cloudflare junto com os registros do site.
- Nameservers na Namecheap. Com uma chave de API da Namecheap, a mesma tarefa troca os nameservers dos domínios para o Cloudflare. Antes, ela copia os registros DNS de cada domínio da Namecheap para a nova zona, para que o site e o e-mail continuem funcionando. Um domínio cujos registros não podem ser todos copiados (redirecionamentos de URL, encaminhamento de e-mail da Namecheap) fica como está, e o log da tarefa explica o motivo.
- Busca. Uma tabela com todos os domínios que suas conexões do Cloudflare e da Namecheap enxergam: em qual conta cada um está, seu status e seus nameservers. Digite para filtrar ou cole uma lista de domínios; abra uma zona no painel do Cloudflare com um clique; exporte para CSV.

**COFRE DE LOGINS**

- Guarde o login, a senha e o segredo 2FA de cada conta Google, Cloudflare e Namecheap ao lado da conexão correspondente e obtenha o código 2FA atual com um clique.
- Criptografado no seu navegador com uma senha mestra (AES-256-GCM, chave derivada com Argon2id). Bloqueia sozinho após o tempo que você escolher e quando o navegador é reiniciado.

**TAREFAS**

- As tarefas rodam em segundo plano, sobrevivem à reinicialização do navegador, podem ser pausadas, retomadas e exportadas para CSV.
- O ícone na barra de ferramentas avisa quando uma tarefa precisa de você.
- Várias contas Google e conexões do Cloudflare e da Namecheap lado a lado; cada tarefa lembra a quem pertence.
- Um arquivo de backup criptografado leva suas conexões do Cloudflare e da Namecheap, as configurações e o cofre para outro navegador.

A extensão não indexa nada por conta própria e não consegue obrigar o Google a indexar uma página: quem decide é o Google. Ela tira das suas mãos os cliques repetitivos.

**O QUE VEM POR AÍ**

Planejado, sem datas: Bing Webmaster Tools e IndexNow, Yandex.Webmaster, remoção de URLs em massa, mais registradores, Bunny DNS. O roadmap e um espaço para suas ideias: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**IDIOMAS DA INTERFACE**

Inglês e russo. Mais idiomas estão planejados.

**PRIVACIDADE**

Sem analytics, sem telemetria, nada guardado em servidor. As solicitações vão do seu navegador ao Google, ao Cloudflare e à Namecheap com as suas próprias contas. Apenas o login com o cliente Google integrado passa pelo servidor de login auth.webmaster.software, que não armazena nada. Política de privacidade: [webmaster.software/privacy](https://webmaster.software/privacy/)

Código aberto (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Guias: [webmaster.software/guides](https://webmaster.software/guides/)
