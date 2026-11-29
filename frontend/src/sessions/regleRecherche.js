// SCRUM-196 : critères de la recherche des sessions (page Sessions) : texte, formation, formateur, modalité et période
// « Du … au … » (dates AAAA-MM-JJ) ; vides = « Toutes » / « Tous »
export const CRITERES_VIDES = { recherche: '', formation: '', formateur: '', modalite: '', du: '', au: '' }

// Une recherche ou un filtre est actif : « Effacer les filtres » s'affiche
export const filtreActif = (c) => Boolean(c.recherche.trim() || c.formation || c.formateur || c.modalite || c.du || c.au)

// Nombre de filtres appliqués (affiché sur « Filtrer ») : la période compte pour un
export const nombreFiltres = (c) => [c.formation, c.formateur, c.modalite, c.du || c.au].filter(Boolean).length

// Période : « au » avant « du » (impossible depuis le calendrier ; le backend refuse aussi : 400) -> pas de recherche
export const periodeInvalide = (c) => Boolean(c.du && c.au && c.au < c.du)
