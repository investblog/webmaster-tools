¿Has enviado un sitemap y aun así Search Console sigue mostrando páginas como «Rastreada: actualmente sin indexar» o «Descubierta: actualmente sin indexar»? Webmaster Tools solicita su indexación y valida la corrección mientras tú haces otra cosa. Además, añade y verifica sitios en bloque, envía sitemaps, traslada dominios a Cloudflare y cambia sus servidores de nombres en Namecheap.

Un solo panel lateral para el trabajo en bloque en las consolas para webmasters, que de otro modo lleva horas de clics. Hoy funciona en Google Search Console; Bing Webmaster Tools y Yandex.Webmaster están previstos.

**GOOGLE SEARCH CONSOLE**

- Solicita la indexación de las páginas que Google ha dejado fuera. Abre la página del motivo en el informe «Indexación de páginas» y pulsa «URLs from the reason page». La extensión pulsa «Solicitar indexación» para cada URL en tu pestaña abierta de Search Console, a ritmo humano, se detiene al llegar a la cuota diaria de Google y al final pulsa «Validar corrección». También sirven una lista pegada, un archivo, un sitemap o una exportación de Search Console.
- Revisa la lista antes de solicitar. La tabla del motivo guarda lo que Google recuerda, no lo que el sitio sirve hoy: a menudo una redirección, un 404, una página con noindex o con la canónica apuntando a otra URL, un host que ya no resuelve. «Check URLs» consulta cada página desde tu navegador y marca las que Google rechazaría; «Remove from the list» las saca de la tarea, para que la cuota diaria vaya a páginas que se pueden indexar.
- Sitemaps en bloque. Envía un sitemap para cada sitio a partir de una sola plantilla de dirección y muestra lo que responde Search Console.
- Añade y verifica sitios en bloque. Pega una lista de dominios: la extensión los añade como propiedades de Search Console y verifica la propiedad con un registro TXT de DNS. Con Cloudflare crea el registro ella misma y espera a que Google lo vea; con cualquier otro proveedor de DNS te muestra el registro que debes añadir a mano.

**CLOUDFLARE Y NAMECHEAP**

- Zonas y registros de Cloudflare. Si quieres, añade los dominios a Cloudflare junto con los registros del sitio.
- Servidores de nombres en Namecheap. Con una clave API de Namecheap, la misma tarea cambia los servidores de nombres de los dominios a Cloudflare. Primero copia los registros DNS de cada dominio de Namecheap a la nueva zona, para que el sitio y el correo sigan funcionando. Un dominio cuyos registros no se pueden copiar todos (redirecciones de URL, reenvío de correo de Namecheap) se queda como está, y el historial de la tarea explica el motivo.
- Buscar. Una sola tabla con todos los dominios que ven tus conexiones de Cloudflare y Namecheap: en qué cuenta está cada uno, su estado y sus servidores de nombres. Escribe para filtrar o pega una lista de dominios; abre una zona en el panel de Cloudflare con un clic; exporta a CSV.

**ALMACÉN DE CREDENCIALES**

- Guarda el usuario, la contraseña y el secreto 2FA de cada cuenta de Google, Cloudflare y Namecheap junto a su conexión, y obtén el código 2FA actual con un clic.
- Cifrado en tu navegador con una contraseña maestra (AES-256-GCM, clave derivada con Argon2id). Se bloquea solo tras el tiempo que elijas y al reiniciar el navegador.

**TAREAS**

- Las tareas se ejecutan en segundo plano, sobreviven a un reinicio del navegador, se pueden pausar y reanudar, y se exportan a CSV.
- El icono de la barra de herramientas avisa cuando una tarea te necesita.
- Varias cuentas de Google y conexiones de Cloudflare y Namecheap a la vez; cada tarea recuerda de quién es.
- Un archivo de copia de seguridad cifrado lleva tus conexiones de Cloudflare y Namecheap, los ajustes y el almacén a otro navegador.

La extensión no indexa nada por sí misma ni puede obligar a Google a indexar una página: decide Google. Te quita de encima los clics rutinarios.

**PRÓXIMAMENTE**

Previsto, sin fechas: Bing Webmaster Tools e IndexNow, Yandex.Webmaster, eliminación de URLs en bloque, más registradores, Bunny DNS. La hoja de ruta y un sitio para tus ideas: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**IDIOMAS DE LA INTERFAZ**

Inglés y ruso. Hay más idiomas previstos.

**PRIVACIDAD**

Sin analítica, sin telemetría, nada se guarda en un servidor. Las solicitudes van de tu navegador a Google, Cloudflare y Namecheap con tus propias cuentas. Solo el inicio de sesión con el cliente de Google integrado pasa por el servidor de inicio de sesión auth.webmaster.software, que no guarda nada. Política de privacidad: [webmaster.software/privacy](https://webmaster.software/privacy/)

Código abierto (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Guías: [webmaster.software/guides](https://webmaster.software/guides/)
