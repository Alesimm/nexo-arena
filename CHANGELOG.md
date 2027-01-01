# Historial de cambios

## 1.16.0 — 31/12/2026

**Nuevo**
- Diferencia de oro al pulsar Tab: mientras tienes abierto el marcador de LoL, cada línea enseña quién va por delante y por cuánto, y arriba el total de cada equipo. No hace falta abrir el panel.
- La app mide el marcador en pantalla para colocar cada marca en su fila, con cualquier escala. Si no lo consigue, enseña una tira arriba con los dos campeones de cada línea, que se puede mover con Ctrl + Shift + M.
- Usa la tecla que tengas puesta en LoL para mantener el marcador abierto. Se apaga en Ajustes › Overlay y HUD.
- Cuenta el valor de los objetos que se ven en el marcador. El oro sin gastar de los demás no lo enseña el juego y no se estima.

**Mejorado**
- El oro en objetos del panel y del marcador compacto usa el precio total oficial de cada objeto.

## 1.15.3 — 31/12/2026

**Corregido**
- El HUD (subir habilidad, minimapa, oro y compra) y el marcador automático ya no salen en la pantalla de carga: esperan a que empiece la partida y a que la interfaz del juego esté en pantalla. La app y la bandeja dicen «Cargando partida» mientras tanto.
- Las builds de soporte enseñan su objeto: el Mapamundi de salida y la mejora que le toca a cada campeón, marcada como gratis. También se incluye al importar los objetos al cliente.
- El HUD ya no propone comprar la mejora de soporte. Al completar la misión avisa de que la tienes gratis en la tienda.
- El plan de partida se queda visible durante la carga; antes desaparecía justo cuando había tiempo de leerlo.
- Una línea igualada se mostraba como «EVEN» y daba por hecho que ganaba el rival. Ahora dice «igualada» y no inventa un consejo.
- Las rutas ya no juntan objetos que el juego no deja llevar a la vez (por ejemplo, Dominik y Recordatorio Mortal), y el HUD no propone uno que choque con lo que ya llevas.
- Las botas de nivel 3, que son un premio de misión, ya no aparecen como compra.
- A los encantadores ya no se les recomiendan objetos de luchador contra el daño físico.
- Las botas de la runa Calzado Mágico cuentan como botas al calcular la siguiente compra.

**Mejorado**
- La ruta del tirador tiene siete objetos, porque desde la temporada 2026 sus botas pasan al hueco de misión.
- Las builds con pocas partidas ya no enseñan un porcentaje de victorias, y la de alto elo solo aparece con muestra suficiente.
- Los componentes de cada objeto caben en su columna en ventanas pequeñas.

## 1.15.2 — 31/12/2026

**Corregido**
- Las ventanas del overlay (`HUD`, `Panel`, `Marcador` y `Aumentos`) se marcan explícitamente con `WS_EX_TOOLWINDOW` y sin `WS_EX_APPWINDOW` para no aparecer en Alt+Tab ni en Vista de tareas.
- La ventana dueña oculta del overlay ya no lleva el título `VeyraLoL` (evita miniaturas vacías sin icono en el selector de ventanas).
- La ventana principal ya no oculta su WebView interno al minimizarse o pasar a segundo plano, evitando que aparezca vacía en blanco en Alt+Tab o al volver a abrirla. Sigue pausando animaciones (`html.asleep`) y liberando memoria a los 5 s.

## 1.15.1 — 30/12/2026

**Corregido**
- Las partidas de práctica ya no cuentan en victorias, KDA, objetivos, campeones ni etiquetas de otros jugadores. Se ven en el historial como «No cuenta».
- Al cerrar LoL, un rango público atrasado podía sustituir al que ya se había leído del cliente y descuadrar la gráfica de PL. Ahora se conserva el más reciente.
- Con el panel de partida en su tamaño mínimo, «Abrir app» y el botón de cerrar quedaban fuera de la ventana.
- Mi perfil se salía por la derecha en ventanas pequeñas con la escala al 125 %.
- Si el cliente de LoL respondía sin historial durante la selección de campeones, se perdían las partidas guardadas en tu perfil.
- En el Tracker, elegir a otro jugador desde una partida compartida volvía a abrir esa misma partida, y «Mi cuenta» podía buscarte en la región del último jugador consultado.
- «Sugerencias» enseñaba por un momento la lista de la línea anterior al cambiar de línea, y se quedaba en «Cargando» si la fuente fallaba. Ahora lo dice y lo vuelve a intentar.
- Una dirección interna mal escrita ya no muestra la pantalla de error.

**Mejorado**
- Se puede buscar a un jugador sin escribir su etiqueta: se prueba con la habitual de la región. Si no aparece, lo escrito se queda en la casilla para corregirlo. También desde la búsqueda rápida (Ctrl + K).
- En Inicio, cada partida reciente abre su detalle; antes todas llevaban a Mi perfil.
- Inicio avisa cuando no se pudo actualizar tu cuenta y cuando el meta es una copia guardada, con su fecha.
- Cuando la fuente pública no responde, la app lo dice en lugar de afirmar que el jugador no existe.
- La letra más pequeña se lee mejor con la escala reducida.
- Las tarjetas de partida reservan el sitio de los diez jugadores mientras se cargan.

## 1.15.0 — 30/12/2026

**Diseño e inicio**
- Inicio general renovado: buscador de jugadores, accesos rápidos a En vivo, Builds, Tracker y Análisis, tarjetas compactas de cuenta, sesión, objetivos y campeones, y tarjetas ilustradas del meta por línea.
- Vuelven los iconos en todas las secciones de la barra superior, el selector Companion / Arena, el botón de overlay, las pestañas del panel en partida y las acciones principales.
- Paleta oscura refinada con bordes nítidos de 1 px, esquinas equilibradas, etiquetas legibles y proporciones más limpias en toda la app y el overlay.

**Iconos y ventana**
- Vuelve el emblema grabado original tanto en el icono principal de la barra de tareas como en el icono de segundo plano de la bandeja del sistema.
- La escala de la interfaz ahora aplica zoom real sobre toda la ventana principal sin afectar al overlay dentro de la partida.
- La app viene al 80 % de escala por defecto y se abre en una ventana más amplia (1766 × 967 en 1080p, 1960 × 1240 en 1440p) para que todo quepa ordenado.

## 1.14.0 — 30/12/2026

**Diseño**
- Las secciones pasan a una barra superior de dos filas: arriba, la búsqueda, el estado de LoL, el overlay y los ajustes; abajo, tu cuenta, las secciones y el cambio entre Companion y Arena. El contenido gana todo el ancho del menú lateral.
- Botones de atrás y adelante, como en un navegador.
- Letra y botones más grandes, y la ventana se abre más ancha (1651 × 936 en 1080p).

**Mi perfil**
- Nueva estructura: a la izquierda, tus rangos, el rendimiento por campeón y con quién has jugado últimamente; en el centro, el historial por días.
- «Jugaste recientemente con» muestra a quienes repiten equipo contigo, con el resultado juntos, y señala a tus amigos del cliente. La lista de amigos se queda en tu equipo.
- Cada día resume victorias, KDA y puntos de liga, con los campeones que jugaste.
- Las partidas son tarjetas con KDA, daño y súbditos por minuto, objetos, tu puesto y los diez jugadores.
- Puntos de liga de cada clasificatoria, cuando se pueden saber con certeza, y una pestaña propia con su evolución.

**Partidas**
- Al abrir una partida se ve a pantalla completa: tu actuación con la ilustración del campeón y, debajo, las pestañas Resumen y Estadísticas.
- Tablas por equipo con puesto (MVP y ACE), rango actual, objetos, KDA, súbditos y daño.
- Se pasa de una partida a otra con las flechas del teclado y se cierra con Esc o Atrás. Funciona igual en Inicio, Mi perfil y Tracker.

**Segundo plano**
- Icono nuevo en la bandeja, dibujado al tamaño exacto de tu pantalla. El clic izquierdo abre la app y el derecho, el menú.
- Menú oscuro con iconos: estado de LoL, accesos a En vivo, Builds y Mi perfil, overlay e inicio con Windows, actualizaciones, ajustes y salir.

**Corregido**
- Al abrir VeyraLoL estando ya en segundo plano, la ventana podía quedarse en blanco y no volver a cerrarse. Ahora la segunda copia avisa a la que está abierta y es ella la que se enseña.
- El HUD, el panel y las demás ventanas del overlay ya no aparecen en Alt+Tab.
- Si la app se había abierto como administrador, abrirla otra vez iniciaba una segunda copia.

## 1.13.0 — 30/12/2026

**Diseño**
- Vuelven los fondos negros neutros y los colores anteriores, con el naranja como acento.
- Menú lateral renovado: secciones agrupadas, builds rápidas de tus campeones, tu cuenta con su emblema y un botón para reducirlo a iconos.
- Inicio nuevo: cabecera con tu ilustración, icono y rangos, resumen de tus últimas 20 partidas, historial por días y tus objetivos.
- Fotos de campeón cuadradas, sin el marco negro y alineadas en columnas en toda la app.
- Pantalla de carga original de vuelta y mejorada, con el emblema, el lema y una barra que avanza según lo que ya cargó.
- La app se abre con un tamaño adaptado a tu pantalla (1536 × 936 en 1080p).

**Mi perfil**
- Cada partida se abre en la misma página, con los diez jugadores, objetos, objetivos de equipo y bloqueos.
- El detalle funciona con LoL cerrado, también en las partidas que se guardaron desde el cliente. Con LoL abierto se guardan solas las 20 últimas y después se ven sin conexión.
- Todo el historial guardado, no solo las últimas 40 partidas, con filtro por cola y por campeón.
- Tabla de campeones con súbditos y daño por minuto, y acceso a su build.

**Cambiado**
- Inicio, Mi perfil y Tracker comparten el mismo historial.
- Análisis compara con tu rival de línea también con LoL cerrado.

**Corregido**
- El icono de la cuenta no aparecía si se vinculó sin él.
- Con datos públicos, los guardianes colocados se llamaban «puntuación de visión».

## 1.12.0 — 30/12/2026

**Diseño nuevo**
- Menú lateral con todas las secciones y tu cuenta siempre a mano; arriba quedan la búsqueda (Ctrl + K), el estado de LoL y el overlay. En ventanas estrechas el menú pasa a iconos.
- Colores, letra, esquinas y espacios unificados en toda la app. Los bloques se separan por tono y el color de acento queda para lo elegido y la acción principal.
- Inicio con tu perfil, tus últimas partidas, tus campeones y los mejores de cada línea.
- Jugadores de la partida en dos tablas, una por equipo, con rango, temporada, resultados con el campeón, KDA y súbditos. Un clic abre objetos y la build contra ese rival.
- Overlay a juego: panel más limpio, pestañas visibles también en el tamaño mínimo y una barra de oro para la próxima compra.
- Builds, Análisis, Mi perfil, Tracker y las pantallas de Arena siguen el mismo estilo.

**Cambiado**
- Si la fuente de builds no responde, se enseña la última copia guardada con su fecha, también tras un cambio de parche.
- Las notas de aumentos vienen apagadas en instalaciones nuevas y ya no señalan una carta como la mejor. Se activan en Ajustes → Overlay y HUD.

**Proyecto**
- Licencia MIT.
- Pruebas automáticas en GitHub con cada cambio.

## 1.11.0 — 30/12/2026

**Nuevo**
- Plan de partida en tres puntos: cómo empezar, cuándo eres fuerte y qué hacer en las peleas. Se lee en la selección y arriba del todo en la pantalla de carga.
- La build y las runas siguen a la vista mientras carga la partida.
- Rival de línea en la selección. Usa el rol que enseña LoL cuando está disponible (parche 27.1); si no, lo estima con los cinco rivales a la vista. Se puede cambiar con un clic.
- Resumen de cada partida en Análisis: tu mayor ventaja, lo que más te costó y qué objetivos cumpliste.
- Registro local de errores y botón «Copiar diagnóstico» en Ajustes, sin datos personales.
- Preparado para la runa Titanborn del parche 27.1.

**Corregido**
- La copia de seguridad no incluía el historial de partidas, los PL ni los objetivos. Ahora los guarda, y al importarla se unen con los que ya tengas.

## 1.10.0 — 29/12/2026

**Rendimiento**
- En la misma partida simulada, la app pasa de gastar un núcleo y medio de procesador (153 %) a un 14 %; con la ventana abierta y sin partida, del 32 % al 7 %.
- La app ya no repinta mientras el juego la tapa, está minimizada o en la bandeja, y suelta memoria a los pocos segundos.
- Las ventanas reciben avisos cuando algo cambia, en lugar de preguntar varias veces por segundo.
- El panel, el HUD y los aumentos se preparan ocultos en la pantalla de carga: el panel asoma en torno a 0,1 s desde la primera vez (antes, 0,75 s). Al terminar la partida se cierran y devuelven su memoria.
- El atajo del panel se lee cada 20 ms en partida (antes, 80 ms).
- Medir las habilidades y el minimapa captura solo esas dos zonas de la pantalla y se repite cada 15 s en lugar de cada 4 s.
- Menos consultas al cliente de LoL, y el parche y los datos de campeones se reutilizan entre arranques.
- El parpadeo de la habilidad y los avisos de Dragón y Barón gastan una fracción de lo que gastaban. El aro de objetivo disponible da tres pulsos y se queda fijo.

**Cambiado**
- Arranque sin esperas artificiales y cambio de sección inmediato.
- El panel entra y sale con una transición corta y devuelve el foco al juego al cerrarse. También se suavizan las secciones, las pestañas y las ventanas emergentes.

**Corregido**
- Cambiar de ventana justo después de abrir el panel podía dejar el overlay encima del escritorio.

## 1.9.0 — 29/12/2026

**Nuevo**
- Notas propias por campeón y por rival. Se escriben en Builds o En vivo, se guardan solas, se leen en el panel dentro de la partida y entran en la copia de seguridad.
- «Mejores compañeros» en Builds: con quién gana más cada campeón, según la línea del compañero. El orden tiene en cuenta el número de partidas.

**Cambiado**
- En Arena y URF se avisa de que la build es de clasificatoria: no hay estadísticas públicas de esos modos.

**Corregido**
- El consejo de la guía de línea salía en inglés; ahora es una lectura propia en español basada en los datos del enfrentamiento.
- El servidor de desarrollo se bloqueaba por vigilar los archivos que genera Rust.

## 1.8.0 — 29/12/2026

**Nuevo**
- Análisis rehecho: última sesión, objetivos personales, evolución de PL, comparación con el rival de línea y franjas del día.
- Vinculación del perfil con Riot ID, sin contraseña ni LoL abierto.
- Secciones de Arena en la búsqueda rápida (`Ctrl + K`).

**Cambiado**
- Aspecto común en toda la app e Inicio, Perfil y Tracker renovados.

**Corregido**
- Análisis mezclaba partidas de cuentas distintas y el gráfico de PL caía al ascender.
- La etiqueta «MVP» solo medía el KDA; ahora se llama «Gran KDA».
- Textos de botones descentrados, etiquetas de gráfico amontonadas y plurales.

## 1.7.0 — 29/12/2026

- Rol deducido en personalizadas y corregible a mano.
- El HUD sigue la build elegida y marca los objetivos dentro de cada foso.
- La habilidad a subir parpadea y respeta los rangos que permite el juego.
- Tablero de build con runas, objetos y habilidades en una pantalla.
- Corregidas la lectura de las runas más usadas y su importación.

## 1.6.0

- Actualizador reparado, y copias de seguridad y salas sin pérdida de datos.

## 1.5.0 — 28/12/2026

- El HUD mide en pantalla las habilidades y el minimapa, y sus elementos se mueven por separado.
- Recomendaciones de campeón según meta y rivales, y páginas de runas importables.
- Perfil y tracker se actualizan con LoL cerrado.
- Builds experimentales solo fuera de clasificatoria.

## 1.4.0 — 28/12/2026

- Tiempos de la temporada 2026, importación automática, etiquetas y análisis de partidas.
- Corregidos varios fallos del overlay.

## 1.3.0

- Overlay por eventos de partida, calibración del HUD y ajustes renovados.
