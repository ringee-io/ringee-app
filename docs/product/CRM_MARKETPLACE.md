# Ringee en los marketplaces de CRM

Guía de instalación, ficha y revisión para las diez integraciones de la [matriz de seguimiento](CRM_INTEGRATIONS.md). La instalación de prueba requiere una cuenta del proveedor y un workspace de Ringee con acceso de administrador. La publicación, el envío a revisión y cualquier compra requieren autorización de Ringee.

## Material común de la ficha

- **Nombre sugerido** Ringee. Usar el nombre del proveedor en el texto cuando su política de marca lo permita.
- **Propuesta** Ringee registra las llamadas de tu equipo en el CRM y sincroniza contactos y empresas con tu workspace. Las descripciones específicas de cada proveedor aparecen abajo.
- **Categoría** Integración CRM, productividad comercial o telefonía, según la función instalada y los criterios del proveedor.
- **Soporte** `hello@ringee.io` y [Centro de soporte](https://www.ringee.io/support).
- **Enlaces públicos** [Documentación de Ringee](https://docs.ringee.io), [privacidad](https://www.ringee.io/privacy) y [términos](https://www.ringee.io/terms). La ficha debe enlazar la versión pública de esta guía cuando esté publicada.
- **Marca** Usar los archivos aprobados de Ringee de `apps/frontend/public/logos/`. Preparar los tamaños solicitados por cada portal a partir de esos archivos.
- **Datos y permisos** La instalación autoriza el acceso a registros del CRM según el usuario y el plan. Ringee guarda las credenciales cifradas para el workspace. Contactos y empresas pueden importarse a Ringee. Las actividades salientes pueden incluir teléfonos, fechas, resultados, notas, resúmenes, transcripciones y enlaces o archivos de grabación. Desconectar desde Ringee detiene futuras sincronizaciones. Los registros históricos se conservan en sus sistemas correspondientes según sus políticas de retención.
- **Precio** La ficha debe distinguir los requisitos de la cuenta CRM y el plan de Ringee. El coste de consumo de telefonía debe mostrarse con el plan comercial aprobado. Las condiciones de revisión y costes por confirmar se indican en cada proveedor.

## Activar una integración

Cada CRM aparece como "Soon" en **Configuración → Integraciones → CRM** hasta que el entorno la abre. Así se pueden desplegar todos los adaptadores y activar cada uno por separado.

| CRM            | Se abre con                                                       | Opcional                            |
| -------------- | ----------------------------------------------------------------- | ----------------------------------- |
| Pipedrive      | `PIPEDRIVE_OAUTH_CLIENT_ID` y `PIPEDRIVE_OAUTH_CLIENT_SECRET`     | `PIPEDRIVE_DIALER_JWT_SECRET`       |
| GoHighLevel    | `GOHIGHLEVEL_OAUTH_CLIENT_ID` y `GOHIGHLEVEL_OAUTH_CLIENT_SECRET` | `GOHIGHLEVEL_OAUTH_SCOPES`          |
| Kommo          | `KOMMO_OAUTH_CLIENT_ID` y `KOMMO_OAUTH_CLIENT_SECRET`             |                                     |
| Zoho CRM       | `ZOHO_OAUTH_CLIENT_ID` y `ZOHO_OAUTH_CLIENT_SECRET`               | Secretos y región de `.env.example` |
| Capsule        | `CAPSULE_OAUTH_CLIENT_ID` y `CAPSULE_OAUTH_CLIENT_SECRET`         |                                     |
| monday CRM     | `MONDAY_OAUTH_CLIENT_ID` y `MONDAY_OAUTH_CLIENT_SECRET`           | `MONDAY_WEBHOOK_SIGNING_SECRET`     |
| Bitrix24       | `BITRIX24_OAUTH_CLIENT_ID` y `BITRIX24_OAUTH_CLIENT_SECRET`       |                                     |
| noCRM.io       | `nocrm` en `CRM_API_KEY_PROVIDERS`                                | `NOCRM_API_PARTNER_KEY`             |
| ActiveCampaign | `activecampaign` en `CRM_API_KEY_PROVIDERS`                       |                                     |

1. Registrar la app del proveedor con su callback y cargar las dos credenciales. Una variable vacía cuenta como ausente. noCRM.io y ActiveCampaign usan la clave de cada cliente, por lo que se abren por nombre: `CRM_API_KEY_PROVIDERS="nocrm,activecampaign"`.
2. Reiniciar la API y el orchestrator. La API abre la conexión y el orchestrator renueva los tokens al sincronizar, así que ambos necesitan las credenciales.
3. Comprobar que la tarjeta del CRM ofrece conectar y seguir la verificación de abajo con una cuenta de prueba.

Vaciar las credenciales vuelve a cerrar el CRM a conexiones nuevas. Las conexiones OAuth existentes dejan de sincronizar cuando vence su token, por lo que conviene desconectarlas antes.

## Instalación y verificación

1. Preparar la URL HTTPS de Ringee y su API. Configurar cada callback bajo `${BACKEND_URL}/api/crm/<proveedor>/oauth/callback`, con el identificador empleado en la sección correspondiente. Mantener las credenciales de la app en el gestor de secretos y reiniciar los procesos que consumen la configuración.
2. En Ringee, abrir **Configuración → Integraciones → CRM**, elegir proveedor y workspace, y autorizar con la cuenta de prueba. Para noCRM.io y ActiveCampaign, introducir la URL o subdominio y la clave desde la configuración del proveedor.
3. Crear en el sandbox un contacto con nombre `Alicia Prueba`, correo `alicia@example.test`, empresa `Ejemplo Telecom` y un número de prueba controlado por el equipo. Importar los registros, comprobar el vínculo y registrar una llamada de ensayo. Evitar capturar tokens, registros de clientes o números de terceros.
4. Demostrar el resultado de llamada, una nota, la actividad de seguimiento y la grabación o su enlace si el adaptador los admite. Actualizar el contacto en el CRM y comprobar el resultado por la vía de importación disponible. Reenviar únicamente eventos de prueba firmados por el proveedor y verificar que se aplica una sola vez.
5. Verificar por separado la cuenta personal y otra organización, un token revocado o vencido y un motivo de falta de permisos. Desconectar la integración y comprobar que deja de sincronizar. Registrar la versión de la app y del API, el plan y el centro de datos en las evidencias del sandbox.
6. Para la ficha, capturar el selector de workspace en Ringee, la actividad en el CRM y el estado de la conexión. Grabar un recorrido corto con el guion del proveedor correspondiente. Las capturas y videos de una instalación real están pendientes de los sandboxes y deben producirse antes de presentar la ficha.

## 1. Pipedrive

**Ficha.** Sincroniza personas y organizaciones y registra llamadas, tareas, reuniones y grabaciones en Pipedrive. El panel de Ringee puede abrirse desde Pipedrive.

**Configuración.** Crear una app en Developer Hub y cargar `PIPEDRIVE_OAUTH_CLIENT_ID` y `PIPEDRIVE_OAUTH_CLIENT_SECRET`. Registrar el callback `pipedrive` y usar la Installation URL `https://www.ringee.io/integrations/pipedrive/install`. Seleccionar los permisos de contactos, actividades, llamadas, lectura de usuarios y escritura de archivos utilizados por la app. Configurar una Floating Window con destino `https://www.ringee.io/integrations/pipedrive/dialer`. En Ringee, asignar a `PIPEDRIVE_DIALER_JWT_SECRET` el mismo secreto de JWT configurado para esa ventana en Pipedrive. Ringee usa `PIPEDRIVE_OAUTH_CLIENT_SECRET` como respaldo únicamente si la variable dedicada no está configurada. Provisionar la clave publicable del Dialer SDK por workspace con el origen exacto que sirve el iframe. La primera sesión requiere OTP y acceso al workspace.

**Demo y aprobación.** Abrir la ficha de prueba, elegir workspace, iniciar una llamada de ensayo desde el panel y verificar la llamada y el adjunto en la persona. Probar reapertura del panel, permisos de micrófono, instalación con usuario sin sesión y desconexión. Completar ficha, capturas y acceso del revisor en Developer Hub. Confirmar la revocación y desinstalación y si el plan del sandbox tiene un coste. Los webhooks de registros publican autenticación HTTP Basic. La sincronización de Ringee usa las consultas autenticadas del CRM. [Revisión](https://pipedrive.readme.io/docs/marketplace-app-approval-process) · [Instalación](https://pipedrive.readme.io/docs/marketplace-oauth-authorization-state-parameter) · [Ventana flotante](https://pipedrive.readme.io/docs/custom-ui-extensions-floating-window) · [Desinstalación](https://pipedrive.readme.io/docs/app-uninstallation)

## 2. GoHighLevel

**Ficha.** Mantén los contactos y empresas de una subcuenta sincronizados. Los resultados de llamadas y reuniones quedan en el historial del contacto.

**Configuración.** Crear o actualizar la app de subcuenta, cargar `GOHIGHLEVEL_OAUTH_CLIENT_ID` y `GOHIGHLEVEL_OAUTH_CLIENT_SECRET`, y registrar el callback `gohighlevel`. Hacer coincidir `GOHIGHLEVEL_OAUTH_SCOPES` con la app. Para los eventos `ContactCreate` y `ContactUpdate`, configurar la URL `${BACKEND_URL}/api/crm/gohighlevel/webhook` y verificar la firma de la versión actual.

**Demo y aprobación.** Instalar en dos subcuentas de sandbox, actualizar un contacto en una, mostrar la importación en el workspace asociado y registrar una llamada y una tarea. La app requiere revisión de permisos, soporte directo y validación de baja. Confirmar el coste de la cuenta de pruebas y los requisitos de instalación pública. El módulo Call Provider registra llamadas externas y requiere configuración y permisos adicionales. Los calendarios y la activación de Call Provider quedan pendientes. [Creación de app](https://marketplace.gohighlevel.com/docs/oauth/CreateMarketplaceApp/) · [Revisión](https://marketplace.gohighlevel.com/docs/oauth/AppReviewGuidelines/) · [Call Provider](https://marketplace.gohighlevel.com/docs/marketplace-modules/ConversationProviders/)

## 3. HubSpot

**Ficha.** Sincroniza contactos y empresas, y guarda las llamadas de Ringee y las actividades de seguimiento en el registro de HubSpot.

**Configuración.** Usar `apps/hubspot` con UID `Ringee_app`. Conservar los permisos y las URLs de callback del proyecto. Los scopes opcionales permiten leer listas y cargar archivos. Desplegar el receptor firmado en `${BACKEND_URL}/api/crm/hubspot/webhook` antes de subir una versión del proyecto que active los webhooks. La configuración se verificó con `hs project validate`.

**Demo y aprobación.** Crear un contacto y una empresa en un portal de prueba, confirmar que los eventos llegan, registrar una llamada y verificar el resultado y el acceso al audio. También probar una instalación que no conceda los permisos opcionales. Para presentar la ficha, se requieren tres instalaciones activas únicas en cuentas de producción no afiliadas y el acuerdo de Technology Partner. Validar documentación, imágenes y disponibilidad pública. La Calling Extension exige un montaje propio y pruebas de ciclo de llamada con su SDK. [Listado en Marketplace](https://developers.hubspot.com/docs/apps/developer-platform/list-apps/listing-your-app/app-marketplace-listing-requirements) · [Calling Extension](https://developers.hubspot.com/docs/api-reference/latest/crm/extensions/calling-extensions/receive-incoming-calls)

## 4. Kommo

**Ficha.** Sincroniza contactos y empresas de Kommo y registra llamadas, notas y tareas de seguimiento en su historial.

**Configuración.** Registrar la integración en el workspace técnico y cargar `KOMMO_OAUTH_CLIENT_ID` y `KOMMO_OAUTH_CLIENT_SECRET`. Registrar el callback `kommo`. El dominio de la cuenta se valida antes del canje y de la renovación.

**Demo y aprobación.** Mostrar el vínculo de contacto y empresa, el registro de llamada y el enlace de audio. Repetir la instalación y la renovación con dos subdominios. El workspace técnico gratuito tiene límites específicos y caduca a los tres meses si no se extiende. Preparar el widget conforme al checklist de Kommo si se incluye telefonía en la ficha. Quedan pendientes el paquete del widget, los adjuntos y los eventos autenticados. [Cuenta técnica](https://developers.kommo.com/docs/technical-account) · [Checklist](https://developers.kommo.com/docs/getting-listed) · [VoIP](https://developers.kommo.com/docs/voip)

## 5. Zoho CRM

**Ficha.** Sincroniza contactos y cuentas de Zoho CRM con el historial de llamadas, citas, tareas y grabaciones de Ringee.

**Configuración.** Registrar un cliente OAuth Server-based y cargar `ZOHO_OAUTH_CLIENT_ID` y `ZOHO_OAUTH_CLIENT_SECRET`. Registrar el callback `zoho`. Habilitar Multi-DC, proporcionar los secretos regionales si la consola los distingue y revisar las regiones admitidas en `.env.example`.

**Demo y aprobación.** Realizar una instalación por centro de datos habilitado en la ficha, sincronizar contactos y cuentas y comprobar llamadas, eventos y adjuntos. Preparar descripción, logo, capturas y acceso para la revisión técnica y de seguridad. Zoho declara que no cobra por desarrollar extensiones. Un plan de CRM o los servicios de telefonía pueden tener coste según la cuenta. PhoneBridge se tramita aparte y requiere validación del proveedor. [Multi-DC](https://www.zoho.com/crm/developer/docs/api/v8/multi-dc.html) · [Presentación](https://www.zoho.com/marketplace/help-guide/listing-marketplace.html) · [FAQ](https://www.zoho.com/marketplace/faq.html) · [PhoneBridge](https://www.zoho.com/voice/zoho-telephony.html)

## 6. noCRM.io

**Ficha.** Trabaja leads de noCRM.io desde Ringee y guarda llamadas, comentarios y grabaciones en cada lead.

**Configuración.** En noCRM.io, generar una API key y copiar el subdominio. Ingresar ambas en Ringee. Verificar el acceso a los adjuntos en el plan de la cuenta. Para registrar llamadas nativas, habilitar la cuenta con el programa de partners y configurar `NOCRM_API_PARTNER_KEY` en Ringee. Las conexiones que usan solo la API key guardan el resumen como comentario del lead.

**Demo y aprobación.** Buscar un lead por teléfono, importar su client folder y comprobar el registro y grabación de una llamada. Para la ficha VoIP, solicitar la clave de partner y acordar la activación `/api/v2/partners/activate`, la revocación y el enlace dentro del CRM. El destino existente para precargar el número es `/dashboard/call?phoneNumber=14155552671` con el código de país en el número. El enlace debe verificarse con noCRM.io. La publicación y sus condiciones comerciales dependen del programa de partners. [Directorio](https://help.nocrm.io/en/articles/14-what-integrations-does-nocrm-offer) · [Programa VoIP](https://www.nocrm.io/en/voip-solutions-integration)

## 7. Capsule

**Ficha.** Sincroniza personas y organizaciones y agrupa las llamadas, tareas y grabaciones de Ringee en el historial de Capsule.

**Configuración.** Registrar una aplicación OAuth web, configurar el callback `capsule`, y cargar `CAPSULE_OAUTH_CLIENT_ID` y `CAPSULE_OAUTH_CLIENT_SECRET`. El adaptador usa `read write`. Una instalación con tipos de actividad Call y Meeting permite ver esas categorías en Capsule.

**Demo y aprobación.** Demostrar la importación de una persona con su organización y la grabación adjunta al historial. Verificar una tarea asignada y la renovación OAuth. El portal de desarrollo permite registrar la app. La inclusión en el catálogo y sus condiciones se deben confirmar con Capsule. [Registro OAuth](https://developer.capsulecrm.com/v2/overview/authentication) · [Integraciones](https://capsulecrm.com/support/integrations/)

## 8. monday CRM

**Ficha.** Sincroniza tus tableros de contactos y cuentas y añade el historial de llamadas y próximas acciones de Ringee.

**Configuración.** Cargar `MONDAY_OAUTH_CLIENT_ID` y `MONDAY_OAUTH_CLIENT_SECRET`, activar OAuth 2.1 y registrar el callback `monday`. Solicitar permisos para identificar la cuenta y leer o escribir tableros, usuarios y actualizaciones según el flujo de la app. En Ringee, seleccionar los IDs de los tableros de contactos y cuentas y, opcionalmente, el de tareas. Los IDs seleccionados deben ser distintos y el usuario debe tener acceso de edición a cada tablero. El tablero de contactos requiere exactamente una columna Phone y exactamente una columna Email. Si se selecciona un tablero de tareas, este requiere exactamente una columna Date y admite una columna People para la asignación. Las columnas archivadas no cuentan.

**Demo y aprobación.** Probar dos tableros de contactos con acceso distinto y verificar que el registro se importa solo desde el elegido. Mostrar una actualización, una tarea y un archivo de audio en la cuenta de pruebas. La suscripción de webhooks debe crearse desde una app con función de integración y JWT emitido para `${BACKEND_URL}/api/crm/monday/webhook`; cargar `MONDAY_WEBHOOK_SIGNING_SECRET`. Confirmar entrega y reto en la app real. El Marketplace revisa la elegibilidad del producto, la monetización nativa cuando aplica, la retención de datos y el consentimiento. Su política excluye apps creadas principalmente con no-code o código generado por IA y requiere confirmar elegibilidad del producto Ringee con su equipo. [Publicación](https://developer.monday.com/apps/docs/submit-your-app) · [Seguridad](https://developer.monday.com/apps/docs/privacy-and-security) · [Monetización](https://developer.monday.com/apps/docs/monetization) · [Webhooks](https://developer.monday.com/api-reference/reference/webhooks)

## 9. Bitrix24

**Ficha.** Conecta tu portal Bitrix24 Cloud para sincronizar contactos y empresas y registrar actividades de llamadas, reuniones y seguimiento.

**Configuración.** Registrar en Partner Area, cargar `BITRIX24_OAUTH_CLIENT_ID` y `BITRIX24_OAUTH_CLIENT_SECRET`, y configurar el callback `bitrix24`. Instalar la app en el portal de pruebas con permisos CRM y lectura básica de usuarios. Introducir la URL del portal cloud en Ringee.

**Demo y aprobación.** Mostrar la actividad de llamada y una tarea CRM vinculada al contacto, y verificar un comentario con adjunto. Completar la ficha con información de precios del servicio, EULA, privacidad y acceso para moderación. Comprobar acceso REST en el plan de pruebas. Bitrix24 publicita Vibe+ o el período de prueba para apps locales y webhooks en cloud. Para la categoría de telefonía, corroborar los requisitos de telefonía externa y su coste por separado. [Acceso REST](https://apidocs.bitrix24.com/first-steps/access-to-rest-api.html) · [Moderación](https://apidocs.bitrix24.com/market/preparing-to-publish/common-requirements.html) · [Telefonía](https://apidocs.bitrix24.com/market/preparing-to-publish/requirements-telephony.html)

## 10. ActiveCampaign

**Ficha.** Registra los resultados de llamadas de Ringee en el historial de contactos y programa tareas de seguimiento.

**Configuración.** Copiar la API URL HTTPS y API key de **Settings → Developer**. La conexión admite los dominios oficiales enumerados en el adaptador. Verificar permisos de cuentas y tareas y un tipo de tarea de seguimiento. Si la cuenta acepta registros sin correo, activar contactos solo por teléfono antes de probar esa ruta.

**Demo y aprobación.** Importar un contacto y su cuenta, registrar una llamada y crear una tarea. Las llamadas y reuniones usan los tipos Call y Meeting cuando están disponibles para el contacto. Las otras cuentas reciben una nota. Probar un token con permisos limitados y el flujo con correo requerido. Solicitar el sandbox y confirmar con App Partner el canal de listado de una integración API externa. Si procede App Studio, preparar su configuración, logo cuadrado de 200 px, cabecera de 980 × 268 px y acceso para revisión. App Studio está disponible sin coste adicional para cuentas de pago y sandboxes admitidos. [App Partner](https://www.activecampaign.com/partners/app) · [Sandbox](https://developers.activecampaign.com/page/developer-sandbox-accounts) · [App Studio](https://developers.activecampaign.com/docs/getting-started-and-guides)
