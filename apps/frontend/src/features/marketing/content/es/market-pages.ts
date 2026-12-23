import { PRICING } from '../../site';

const price = `$${PRICING.organization.price} al mes`;

export const SPANISH_TOPICS = [
  {
    slug: 'agentes-de-voz-ia',
    title: 'Agentes de voz con IA que llaman y agendan | Ringee',
    h1: 'Agentes de voz con IA que llaman y agendan',
    description:
      'Agentes de voz con IA en español que llaman a tus prospectos, los califican y agendan reuniones. Guarda la transcripción y el resultado en un historial.',
    intro:
      'Un agente de voz de Ringee puede llamar en español, hacer preguntas de calificación y agendar una reunión si encuentra un horario válido. Atiende a prospectos que han dado el permiso necesario y deja la grabación, la transcripción y el resultado para tu equipo.',
    sections: [
      {
        title: 'Califica y agenda en la misma llamada',
        text: 'Define las preguntas, los datos que debe recoger el agente y el calendario que puede usar. El agente consulta la disponibilidad antes de ofrecer un horario y guarda el acuerdo cuando la reunión queda creada.'
      },
      {
        title: 'Configura el seguimiento',
        text: 'Si el prospecto necesita hablar con una persona, el agente puede solicitar un seguimiento. Tu equipo abre la llamada, revisa lo que se dijo y continúa con los datos recogidos.'
      },
      {
        title: 'Disponibles en ambos planes',
        text: `Los agentes están en Freelancer, gratis para una persona, y en Organization, por ${price} para usuarios ilimitados. Si contesta un buzón de voz, el agente cuelga o deja tu mensaje. Cada llamada consume minutos de telefonía y uso de voz y modelo. Prueba el agente en el navegador antes de llamar.`
      }
    ],
    related: [
      {
        name: 'SDR con IA',
        href: '/es/ai-voice-agents/ai-sdr',
        tagline: 'Califica prospectos y guarda el resultado de la conversación.'
      },
      {
        name: 'Llamadas salientes con IA',
        href: '/es/ai-voice-agents/outbound-calling',
        tagline: 'Conoce el flujo antes, durante y después de una llamada.'
      },
      {
        name: 'Ringee frente a JustCall',
        href: '/es/compare/justcall',
        tagline: 'Compara las herramientas para llamadas de ventas.'
      }
    ],
    faq: [
      {
        question: '¿Puedo escuchar un agente de voz de Ringee en español?',
        answer:
          'Sí. En la muestra de esta página, el agente consulta una hora para una demostración y confirma el horario que acepta Ana.'
      }
    ]
  },
  {
    slug: 'softphone',
    title: 'Softphone para empresas desde el navegador | Ringee',
    h1: 'Softphone para empresas en navegador, Chrome y móvil',
    description:
      'Llama desde el navegador, Chrome o el móvil. Conecta tu operador o centralita por SIP, o contrata un número empresarial en Ringee.',
    intro:
      'Un softphone es una aplicación con la que haces llamadas por internet desde el ordenador o el móvil. Con Ringee puedes llamar sin teléfono de escritorio y guardar notas, grabaciones y resultados en el historial del equipo.',
    sections: [
      {
        title: 'Trabaja desde donde ya llamas',
        text: 'Abre el marcador en el navegador, usa la extensión de Chrome o continúa desde la app móvil. Tu equipo puede consultar el historial de las conversaciones y preparar el siguiente paso.'
      },
      {
        title: 'Conecta tu operador SIP',
        text: 'En un espacio Organization puedes registrar una extensión de tu centralita o conectar un operador SIP compatible. Conservas la numeración de ese operador y puedes gestionar las llamadas desde Ringee.'
      },
      {
        title: 'Compra números cuando los necesites',
        text: `Consulta la disponibilidad y los requisitos de cada país antes de comprar un número. Organization cuesta ${price} para usuarios ilimitados. Los números y las llamadas se cobran aparte.`
      }
    ],
    related: [
      {
        name: 'Conecta tu operador',
        href: '/es/byoc',
        tagline: 'Revisa los requisitos de una extensión SIP compatible.'
      },
      {
        name: 'Marcador de ventas',
        href: '/es/sales-dialer',
        tagline: 'Organiza contactos, notas y resultados de llamadas.'
      },
      {
        name: 'Número de Estados Unidos',
        href: '/es/numero-de-estados-unidos',
        tagline: 'Consulta los números locales y gratuitos disponibles.'
      }
    ],
    faq: [
      {
        question: '¿Necesito instalar una aplicación?',
        answer:
          'Puedes usar el marcador desde el navegador. Ringee también ofrece una extensión de Chrome y aplicaciones móviles.'
      }
    ]
  },
  {
    slug: 'cobranza-con-ia',
    title: 'Cobranza con IA: llamadas de recordatorio de pago | Ringee',
    h1: 'Cobranza con IA para recordar pagos acordados',
    description:
      'Usa agentes de voz con IA para recordatorios autorizados de pago. Tu equipo conserva el historial, el resultado y el seguimiento de cada llamada.',
    intro:
      'Un equipo de cobranza puede usar Ringee para llamar personalmente o enviar a un agente de voz a recordar un pago acordado cuando exista el permiso necesario. El flujo registra el resultado y deja el seguimiento a tu equipo cuando la persona necesita ayuda.',
    sections: [
      {
        title: 'Prepara recordatorios autorizados',
        text: 'Define quién puede recibir la llamada, con qué propósito y en qué horario. Verifica el destinatario antes de divulgar detalles y excluye mensajes sensibles de buzones de voz o terceros.'
      },
      {
        title: 'Atiende solicitudes y disputas con una persona',
        text: 'Configura el agente para registrar el resultado o pedir una devolución de llamada. Usa un canal seguro del negocio para pagos y datos sensibles, y registra una suspensión si hay una disputa o un retiro de autorización.'
      },
      {
        title: 'Revisa las reglas locales',
        text: 'En México, los despachos de cobranza del sector financiero pueden estar sujetos a las reglas de CONDUSEF y REDECO. Para Colombia, Chile u otro país, confirma los límites aplicables a tu organización, el horario, el canal y el tratamiento de datos antes de activar el flujo.'
      }
    ],
    related: [
      {
        name: 'Plantilla n8n de recordatorios autorizados',
        href: '/integrations/n8n/templates/10-authorized-payment-reminders',
        tagline: 'El flujo separa la autorización, la llamada y su resultado.'
      },
      {
        name: 'Agentes de voz con IA',
        href: '/es/agentes-de-voz-ia',
        tagline:
          'Configura cómo se identifica el agente y cuándo avisa al equipo.'
      },
      {
        name: 'REDECO · CONDUSEF',
        href: 'https://eduweb.condusef.gob.mx/redeco/redeco.aspx',
        tagline: 'Consulta el registro y el marco mexicano aplicable.'
      }
    ],
    faq: [
      {
        question: '¿El recordatorio puede cobrar o recibir datos bancarios?',
        answer:
          'Usa el flujo para recordar un pago y registrar el resultado. Mantén el cobro y la captura de datos bancarios en tu canal de pago autorizado.'
      }
    ]
  }
];
