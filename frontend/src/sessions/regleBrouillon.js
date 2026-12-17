// SCRUM-294 : brouillon de session (étapes, message, adresse pour le rouvrir)
export const ETAPES_SESSION = ['Informations', 'Formateurs', 'Apprenants']
export const messageBrouillon = (intitule) => `Brouillon de la session « ${intitule} » enregistré.`
export const lienBrouillon = (id) => `/sessions/brouillons/${id}`
