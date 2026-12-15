// SCRUM-282 : présentation des « Actions à traiter » calculées par le serveur (GET /tableau-de-bord/actions), dans
// l'ordre d'urgence (RG38) et avec le design du prototype : titre (singulier / pluriel), explication, bouton, icône et
// couleurs. Rouge foncé seulement pour les envois en échec, en premier et surlignés (RG46).
export const CATEGORIES_ACTIONS = {
  'envois-echec': { titres: ['Envoi en échec', 'Envois en échec'], detail: 'Adresse e-mail à vérifier', bouton: 'Corriger', icone: 'enveloppe', couleur: '#B42318', fond: '#FEF3F2', urgent: true },
  'documents-manquants': { titres: ['Document manquant', 'Documents manquants'], detail: 'À joindre avant l’envoi', bouton: 'Ajouter', icone: 'document', couleur: '#B7791F', fond: '#FDF6E7' },
  'envoi-retard': { titres: ['Envoi en retard', 'Envois en retard'], detail: 'Date conseillée dépassée', bouton: 'Voir', icone: 'calendrier', couleur: '#0E4A5C', fond: '#EEF6F8' },
  'signatures-attente': { titres: ['Signature en attente', 'Signatures en attente'], detail: 'Conventions non signées', bouton: 'Relancer', icone: 'stylo', couleur: '#475569', fond: '#F1F5F9' },
  'emargement-cloturer': { titres: ['Émargement à clôturer', 'Émargements à clôturer'], detail: 'Session terminée, à fermer', bouton: 'Clôturer', icone: 'coche', couleur: '#0E4A5C', fond: '#EEF6F8' },
  'sessions-peu-remplies': { titres: ['Session peu remplie', 'Sessions peu remplies'], detail: 'Moins de la moitié des places prises', bouton: 'Voir', icone: 'personnes', couleur: '#475569', fond: '#F1F5F9' },
}

// Lignes à afficher : catégories connues, dans l'ordre du serveur ; une ligne à 0 disparaît (RG47)
export function lignesActions(donnees) {
  return (donnees?.categories || [])
    .filter((c) => c.nombre > 0 && CATEGORIES_ACTIONS[c.code])
    .map((c) => {
      const presentation = CATEGORIES_ACTIONS[c.code]
      return { ...presentation, code: c.code, nombre: c.nombre, elements: c.elements, titre: presentation.titres[c.nombre > 1 ? 1 : 0] }
    })
}

// Sessions concernées par une ligne, sans doublon (RG12 : une seule -> fiche de la session ; plusieurs -> fenêtre)
export const sessionsDistinctes = (elements) => [...new Set(elements.map((e) => e.session.id))]

// « du 07/12/2026 au 08/12/2026 », ou « le 07/12/2026 » pour une session d'un jour
const jour = (iso) => iso.split('-').reverse().join('/')
export const datesSession = ({ date_debut: debut, date_fin: fin }) => (debut === fin ? `le ${jour(debut)}` : `du ${jour(debut)} au ${jour(fin)}`)
