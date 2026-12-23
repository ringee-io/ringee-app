# Medición del plan SEO de Ringee

El embudo de solicitudes, aprobaciones y suscripciones pagadas usa los eventos
y el identificador descritos en [Analítica de producto](../engineering/ANALYTICS.md).
En Search Console, mide impresiones, clics y CTR por URL, país y consulta. En
GA4, mide sesiones orgánicas por página de entrada. Conecta las propiedades
del mismo dominio al proyecto Ringee del OpenSEO local.
La etiqueta de GA4 en las páginas de marketing se carga con la primera
interacción. Usa Search Console para medir los clics orgánicos, incluidas las
visitas que terminan antes de esa interacción.

La instancia local requiere un cliente OAuth de Google para ambas conexiones.
Usa las guías de [Search Console](https://github.com/every-app/open-seo/blob/main/docs/SELF_HOSTING_GOOGLE_SEARCH_CONSOLE.md)
y [Google Analytics](https://github.com/every-app/open-seo/blob/main/docs/SELF_HOSTING_GOOGLE_ANALYTICS.md)
para registrar las URL de retorno de la instancia. Configura los secretos
fuera del repositorio y selecciona las propiedades verificadas de Ringee.

## Posiciones en Google

Propuesta inicial de 55 consultas entre tres mercados. Una ejecución semanal,
un dispositivo móvil por mercado y profundidad de 40 resultados. La fórmula
de OpenSEO contempla dos lecturas por consulta. Bajo la tarifa estándar de
DataForSEO, el máximo estimado es USD 0,28 por ejecución y USD 1,12–1,40 por
mes de cuatro o cinco ejecuciones. Confirma el importe que muestra la instancia
antes de activar el seguimiento. [Fórmula de OpenSEO](https://github.com/every-app/open-seo/blob/main/src/shared/rank-tracking.ts) · [Tarifas de DataForSEO](https://dataforseo.com/apis/serp-api)

| Mercado             | Consultas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estados Unidos (32) | sales dialer, sales dialer software, outbound dialer, power dialer, power dialer software, best power dialer, auto dialer, cold calling software, cold call software, dialer for cold calling, best dialer for cold calling, outbound calling software, local presence dialer, ai voice agents, ai cold calling, ai appointment setter, appointment reminder software, ai sdr, ai sdr tools, open source dialer, power dialer pricing, openphone pricing, nooks pricing, aircall pricing, justcall pricing, retell ai pricing, ringcentral alternatives, dialpad alternatives, vapi alternatives, dapta ai alternatives, hubspot dialer, hubspot power dialer |
| España (12)         | agentes de voz ia, agente de voz ia, power dialer, marcador automático, marcador de ventas, softphone, alternativas a ringover, alternativas a aircall, justcall precios, justcall marcador de ventas, teléfono virtual para empresas, número de estados unidos                                                                                                                                                                                                                                                                                                                                                                                               |
| México (12)         | agentes de voz ia, número de estados unidos, número virtual de estados unidos, softphone, power dialer, marcador automático, dapta ai, alternativas a dapta, alternativas a ringover, alternativas a aircall, software de cobranza, cobranza telefónica                                                                                                                                                                                                                                                                                                                                                                                                       |

## Visibilidad en respuestas de IA

Añade las consultas al conjunto de seguimiento existente de Ringee. Guarda
país, motor, mención, URL citada y fecha de ejecución. La primera lectura en
español sirve de referencia para las siguientes.

| Mercado        | Consultas                                                                                                                                                                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| España         | ¿Qué agentes de voz con IA llaman en español y agendan reuniones en Google Calendar? · ¿Qué alternativas a Ringover tienen marcador de ventas y cobran por equipo? · ¿Qué softphone desde el navegador admite mi operador SIP?                                       |
| México         | ¿Qué software de llamadas para equipos de ventas no cobra por usuario? · ¿Cómo consigue una empresa mexicana un número local de Estados Unidos para llamar a clientes? · ¿Qué alternativas a Dapta incluyen un marcador para representantes y agentes de voz con IA? |
| Estados Unidos | What is the best power dialer for a small sales team that does not charge per user? · Which outbound sales dialers offer flat pricing for unlimited users? · What does a power dialer cost for a 10-person SDR team?                                                 |
