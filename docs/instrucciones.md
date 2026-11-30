# Instrucciones para Capturas del Reporte (Overleaf) y Prueba en Vivo

---

## Parte 1: Cómo compilar el reporte en Overleaf

1. Entra a **Overleaf** (`https://www.overleaf.com`) $\rightarrow$ **New Project** $\rightarrow$ **Blank Project**.
2. Copia el contenido completo de `docs/reporte_parcial2.tex` y pégalo en el archivo `main.tex` de Overleaf.
3. En la portada (líneas ~49–52 de `main.tex`), reemplaza los 4 campos entre corchetes con tus datos reales:
   - `[Nombre del Profesor]`
   - `[Tu Nombre Completo]`
   - `[Tu Matrícula]`
   - `[Tu Grupo]`
4. Sube tus 10 capturas de pantalla a la raíz del proyecto de Overleaf usando **exactamente los nombres de archivo** indicados en la tabla de abajo. El documento las detectará automáticamente y las mostrará enumeradas de la **Figura 1** a la **Figura 10** (si falta alguna, Overleaf igualmente compilará sin error mostrando un recuadro con el nombre pendiente).

---

## Parte 2: Instrucciones exactas para sacar las 10 capturas del reporte

### Preparación rápida antes de capturar (2 minutos)
1. Abre **`http://77.113.31.19`**, intenta iniciar sesión **2 veces con una contraseña incorrecta** (esto genera `HTTP 401` para que aparezca la gráfica de *Errores HTTP por Endpoint*).
2. En OpenObserve (`http://77.113.31.19:5080`) $\rightarrow$ **Confiabilidad $\rightarrow$ Alertas**, haz clic en el ícono del lápiz de `Alerta_Fallo_Pipeline_CICD`, cambia la consulta SQL a:
   ```sql
   SELECT * FROM "cicd_events" WHERE status = 'failure'
   ```
   y guarda los cambios.
3. Ejecuta primero la **Prueba de Fallo y Éxito** (Parte 3, pasos A y B) para que GitHub Actions y OpenObserve tengan tanto el fallo bloqueado como el despliegue exitoso registrados.

### Lista exacta de capturas a tomar

| Archivo para Overleaf | Figura | Dónde entrar y qué debe verse en la captura |
| :--- | :---: | :--- |
| `fig1_login_register.png` | Figura 1 | Abre `http://77.113.31.19` (sin sesión iniciada). Captura la tarjeta de **Iniciar Sesión / Registrarse** (con la URL visible arriba). |
| `fig2_crud_users.png` | Figura 2 | Inicia sesión con `admin@devops.local` / `Admin123!` en `http://77.113.31.19`. Crea al menos 1 usuario extra para que la tabla **CRUD de Usuarios** tenga varios registros y botones *Editar* / *Eliminar* visibles. |
| `fig3_pruebas_jest_playwright.png` | Figura 3 | En tu terminal local (`~/Documentos/Escuela/devops/devops-practica`), corre `npm run test:all` y captura la salida donde se vean `26 passed` con la tabla de cobertura ($\ge 86\%$) y `2 passed` de Playwright. |
| `fig4_pipeline_fallo_bloqueado.png` | Figura 4 | En GitHub $\rightarrow$ pestaña **Actions** $\rightarrow$ entra a la ejecución del **push con fallo intencional**. Captura el diagrama de jobs donde `test` aparece en rojo ❌ y `publish` / `deploy` aparecen bloqueados/omitidos (sin conexión SSH). |
| `fig5_pipeline_exitoso_deploy.png` | Figura 5 | En GitHub $\rightarrow$ pestaña **Actions** $\rightarrow$ entra a la ejecución del **push corregido**. Captura el diagrama con los 3 jobs `test` ✅ $\rightarrow$ `publish` ✅ $\rightarrow$ `deploy` ✅. |
| `fig6_logs_cicd_openobserve.png` | Figura 6 | En OpenObserve (`http://77.113.31.19:5080`) $\rightarrow$ **Logs** $\rightarrow$ selecciona el stream **`cicd_events`** $\rightarrow$ deja la barra de búsqueda vacía y presiona **Ejecutar consulta** (rango: *Últimos 30 minutos* o *Última hora*). Captura la lista donde se vean registros con `status: "failure"` (`deploy_blocked: true`) y `event_type: "cd_deploy"` (`status: "success"`). |
| `fig7_trazas_openobserve.png` | Figura 7 | En OpenObserve $\rightarrow$ **Trazas** (pestaña *Trazas*, stream `devops_app`). Asegúrate de que se vean operaciones como `GET /api/users`, `POST /api/users`, `PUT /api/users/:id`, `DELETE /api/users/:id`, `GET /api/health` y spans `db.sqlite.*`. |
| `fig8_dashboard_infraestructura.png` | Figura 8 | En OpenObserve $\rightarrow$ **Dashboards** $\rightarrow$ abre **`Infraestructura EC2 - Parcial 2`** (rango *Últimos 15 minutos*). Captura los 4 paneles en vivo: **Consumo de CPU (%)**, **Consumo de Memoria RAM (%)**, **Ancho de Banda de Red (KB/s)** y **Temperatura del Servidor (C)**. |
| `fig9_dashboard_app_cicd.png` | Figura 9 | En OpenObserve $\rightarrow$ **Dashboards** $\rightarrow$ abre **`Observabilidad Aplicacion y CI/CD - Parcial 2`**. Captura los 4 paneles: **Ejecuciones CI/CD por Estado** (con barras `success` y `failure`), **Peticiones HTTP por Segundo**, **Latencia Promedio por Endpoint** y **Errores HTTP por Endpoint**. |
| `fig10_alertas_openobserve.png` | Figura 10 | En OpenObserve $\rightarrow$ **Confiabilidad $\rightarrow$ Alertas** (pestaña *Todas las alertas*). Captura la tabla con las 3 alertas activas (`Alerta_Alta_Temperatura_EC2`, `Alerta_Alto_CPU_EC2`, `Alerta_Fallo_Pipeline_CICD`). |

---

## Parte 3: Instrucciones para la Prueba en Vivo (Revisión en Clase)

> **Importante (requisito del profesor):** Minutos antes de pasar a evaluar (10–15 minutos antes), debes ejecutar el **push con fallo** y el **push exitoso** para que ya estén frescos en GitHub Actions y OpenObserve y la evaluación sea ágil.

### Paso A — Push con fallo intencional (15 minutos antes de presentar)
Abre tu terminal local en la carpeta del proyecto:
```bash
cd ~/Documentos/Escuela/devops/devops-practica
sed -i "s/API operativa/API rota/" index.js
git commit -am "test: error intencional para demostrar bloqueo CI/CD"
git push origin main
```
1. Abre `https://github.com/Stefano-arp/devops-proyecto-01/actions` y espera ~1 minuto a que termine.
2. Verifica que:
   - El job `test` **falló en Playwright** (esperaba `'API operativa'` y recibió `'API rota'`).
   - Los jobs `publish` y `deploy` **NO se ejecutaron** (conexión SSH a EC2 bloqueada).
   - En OpenObserve $\rightarrow$ **Logs** $\rightarrow$ `cicd_events` apareció el evento `"status": "failure"` y `"deploy_blocked": true`.

### Paso B — Push exitoso (inmediatamente después del Paso A)
En la misma terminal local:
```bash
sed -i "s/API rota/API operativa/" index.js
git commit -am "fix: restaurar health endpoint para despliegue exitoso"
git push origin main
```
1. Espera ~2 minutos a que GitHub Actions complete `test` ✅ $\rightarrow$ `publish` ✅ $\rightarrow$ `deploy` ✅.
2. Verifica en OpenObserve $\rightarrow$ **Logs** $\rightarrow$ `cicd_events` que se registró:
   - `"event_type": "ci_test", "status": "success"`
   - `"event_type": "cd_deploy", "status": "success"`
3. Abre `http://77.113.31.19`, inicia sesión con `admin@devops.local` / `Admin123!` y realiza 1 operación de creación/edición/eliminación para tener trazas recientes listas.

---

### Paso C — Pestañas recomendadas abiertas en tu navegador durante la evaluación
Ten estas 5 pestañas abiertas en orden antes de pasar con el profesor:
1. **Pestaña 1 — GitHub Actions:** `https://github.com/Stefano-arp/devops-proyecto-01/actions` (mostrando arriba el commit fallido ❌ y el commit exitoso ✅).
2. **Pestaña 2 — Tu Sistema Web:** `http://77.113.31.19` (listo para demostrar **Register**, **Login** y **CRUD Users** en vivo).
3. **Pestaña 3 — OpenObserve Logs (`cicd_events`):** `http://77.113.31.19:5080` en **Logs** con el stream `cicd_events` cargado.
4. **Pestaña 4 — OpenObserve Trazas:** `http://77.113.31.19:5080` en **Trazas** (`devops_app`) mostrando peticiones HTTP y spans `db.sqlite.*`.
5. **Pestaña 5 — OpenObserve Dashboards y Alertas:** `http://77.113.31.19:5080` en **Dashboards $\rightarrow$ Infraestructura EC2 - Parcial 2** (CPU, RAM, Ancho de Banda, Temperatura).

### Paso D — Guion rápido de presentación (3–4 minutos)
1. **Sistema funcionando (Pestaña 2):**
   - Muestra la pantalla de **Register** creando un usuario nuevo al vuelo (o inicia sesión con `admin@devops.local` / `Admin123!`).
   - En el dashboard realiza un **CRUD completo**: crea un usuario, edítalo y elimínalo.
2. **Criterio 1 — Bloqueo ante error (Pestaña 1 y Pestaña 3):**
   - Abre la ejecución fallida en GitHub Actions y enseña que **Playwright falló** y **bloqueó `publish` y `deploy` (sin SSH a EC2)**.
   - Cambia a OpenObserve (`cicd_events`) y muestra el registro JSON con `status: "failure"`, `commit_sha`, `branch`, `actor` y `deploy_blocked: true`.
3. **Criterio 2 — Despliegue exitoso (Pestaña 1 y Pestaña 3):**
   - Abre la ejecución aprobada en GitHub Actions (`test` ✅ $\rightarrow$ `publish` ✅ $\rightarrow$ `deploy` ✅).
   - Muestra en `cicd_events` el evento `cd_deploy` con `status: "success"`.
4. **Criterio 3 — Observabilidad simultánea (Pestañas 4 y 5):**
   - En **Trazas**, haz clic en una petición recién ejecutada (`POST /api/users` o `PUT /api/users/:id`) para que el profesor vea el árbol completo HTTP $\rightarrow$ Express $\rightarrow$ `db.sqlite.run/get`.
   - En **Dashboards**, muestra **Infraestructura EC2 - Parcial 2** (CPU, RAM, Ancho de Banda RX/TX y Temperatura) y **Observabilidad Aplicacion y CI/CD - Parcial 2** (CI/CD, RPS, latencia y errores).
   - En **Confiabilidad $\rightarrow$ Alertas**, enseña las reglas de alertas activas.

---

### Plan de contingencia rápido (por si necesitas revisar tu EC2 antes de clase)
Si antes de presentar quieres verificar que todo está saludable en tu servidor EC2 (`EC2 Instance Connect`):
```bash
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
df -h /
free -h
curl -s http://127.0.0.1/api/health
```
Debes ver corriendo 4 contenedores activos:
- `devops-practica-blue` o `devops-practica-green` (`Up ... (healthy)`)
- `openobserve` (`Up ... 0.0.0.0:5080->5080/tcp`)
- `otel-collector` (`Up ...`)
- `host-metrics-agent` (`Up ...`)

Si alguno llegara a estar detenido, simplemente corre:
```bash
docker start openobserve otel-collector host-metrics-agent
```
