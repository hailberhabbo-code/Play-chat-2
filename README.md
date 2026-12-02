# ChatPlay 💬🎮

Chat estilo WhatsApp con juegos multijugador integrados. Esta primera versión incluye **Pong** en tiempo real contra la persona con la que estás chateando.

```
chatplay/
├── www/                    App (HTML/JS) que se empaqueta como APK con Capacitor
│   ├── index.html, style.css, app.js
│   ├── config.js           URL del servidor (opcional)
│   └── games/pong.js       Cliente de Pong
├── server/                 Servidor Node.js (WebSocket): chat, invitaciones y partidas
│   ├── server.js
│   └── pong.js             Lógica de Pong (el servidor es la autoridad)
├── capacitor.config.json
└── .github/workflows/build-apk.yml   Compila el APK en GitHub
```

## 1. Publicar el servidor (necesario para chatear)

El APK solo es el cliente; los mensajes y las partidas pasan por el servidor.

Ejemplo con **Render** (plan gratis):

1. New → Web Service → conecta tu repo.
2. **Root Directory:** `server`
3. **Build Command:** `npm install` · **Start Command:** `node server.js`
4. Copia la URL que te da (por ejemplo `https://chatplay.onrender.com`).

Funciona igual en Railway, Fly.io o cualquier VPS con Node 18+. Usa siempre **HTTPS/WSS**.

> En el plan gratis de Render el servicio se duerme tras unos minutos sin uso (la primera conexión tarda ~30 s) y el disco es temporal: el historial se pierde al reiniciar. Para guardarlo de forma permanente, usa un disco persistente o una base de datos.

## 2. Compilar el APK en GitHub

1. Sube este proyecto a un repositorio en GitHub (rama `main`).
2. *(Opcional)* En **Settings → Secrets and variables → Actions → Variables** crea `SERVER_URL` con la URL del servidor. Así el APK ya viene configurado.
3. Ve a **Actions → Build APK → Run workflow**. (También corre solo en cada push a `main`.)
4. Cuando termine (~5–8 min), abre la ejecución y descarga el artefacto **chatplay-apk**. Dentro está `app-debug.apk`.
5. Instálalo en el teléfono (hay que permitir "instalar apps de orígenes desconocidos").

## 3. Probar sin APK

```bash
cd server
npm install
node server.js
```

Abre `http://localhost:8080` en dos pestañas (o dos navegadores) con nombres distintos, chatea y desafía a Pong desde el botón 🎮. En escritorio puedes mover la paleta con el mouse o con las flechas ← →.

## Cómo se juega

1. Abre el chat con alguien que esté en línea.
2. Toca 🎮 → Pong. La otra persona recibe la invitación y acepta.
3. Arrastra el dedo de lado a lado para mover tu paleta. Gana quien llegue a 5 puntos.
4. El resultado queda registrado en el chat y puedes pedir revancha.

## Cómo añadir más juegos

1. **Cliente:** crea `www/games/<juego>.js` que registre `window.GAMES.<id> = { id, emoji, name, desc, create(canvas, opts) }` y añade su `<script>` en `index.html`.
2. **Servidor:** agrega su lógica (como `server/pong.js`) y permite el nuevo id en el caso `invite` de `server.js`.

## Notas de seguridad y límites

- La identidad es simple: cada dispositivo guarda un token secreto y el servidor lo asocia al nombre elegido. No hay contraseñas ni cifrado de extremo a extremo.
- El APK es de tipo *debug* (se instala sin problema, pero no sirve para subir a Play Store; para eso hay que firmar un *release*).
- No hay notificaciones push: los mensajes llegan mientras la app está abierta o en segundo plano reciente.
