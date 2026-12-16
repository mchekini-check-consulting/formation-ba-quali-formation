// Bibliothèque (SCRUM-234) : tuiles des formations (RG30, RG36, RG37), même calcul que le prototype validé

const MOTS_IGNORES = /^(de|du|des|la|le|les|et|en|d|l|à|a)$/i

export const SEUIL_RECHERCHE = 12

// Adresses des pages de la Bibliothèque (les anciennes /modeles/... y renvoient)
export const LIEN_BIBLIOTHEQUE = '/bibliotheque'
export const LIEN_DOCUMENTS_TYPES = `${LIEN_BIBLIOTHEQUE}/documents-types`
export const lienDocumentType = (type) => `${LIEN_DOCUMENTS_TYPES}/${type.toLowerCase()}`
export const lienDossier = (formation) => `${LIEN_BIBLIOTHEQUE}/formations/${formation}`
// SCRUM-267 (RG-M23) : la feuille d'émargement, seul document type qu'une formation peut copier plusieurs fois
export const FEUILLE_EMARGEMENT = 'EMARGEMENT'
export const lienModeleFormation = (formation, type) => `${lienDossier(formation)}/${type.toLowerCase()}`
// SCRUM-236 : page d'un questionnaire ou d'un quiz (`id` : « origine-CODE » ou identifiant)
export const LIEN_QUESTIONNAIRES = `${LIEN_BIBLIOTHEQUE}/questionnaires`
export const LIEN_QUIZ = `${LIEN_BIBLIOTHEQUE}/quiz`
// SCRUM-240 : copie d'un questionnaire ou d'un quiz propre à une formation ; nouvelle copie (créée à « Enregistrer »)
export const lienCopieFormulaire = (formation, id) => `${lienDossier(formation)}/formulaires/${encodeURIComponent(id)}`
export const lienNouvelleCopie = (formation, source) => `${lienCopieFormulaire(formation, source)}/nouveau`
export const lienFormulaire = ({ type, id }) => `${type === 'QUIZ' ? LIEN_QUIZ : LIEN_QUESTIONNAIRES}/${encodeURIComponent(id)}`

// Ancienne adresse du menu « Modèles » -> adresse de la Bibliothèque (favoris, liens déjà partagés)
export function adresseBibliotheque(ancienne) {
  const chemin = ancienne.replace(/\/+$/, '')
  if (chemin.startsWith('/modeles/generiques')) return chemin.replace('/modeles/generiques', LIEN_DOCUMENTS_TYPES)
  if (chemin.startsWith('/modeles/formations/')) return chemin.replace('/modeles/formations', `${LIEN_BIBLIOTHEQUE}/formations`)
  return LIEN_BIBLIOTHEQUE
}

// Texte sans majuscules ni accents (recherche et classement, RG37)
export const normaliser = (texte) => String(texte).toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')

// Initiales des 2 premiers mots significatifs : « Gestion de projet agile » -> « GP »
export function initiales(nom) {
  const mots = String(nom).replace(/['’]/g, ' ').split(/\s+/).filter((m) => m && !MOTS_IGNORES.test(m))
  return normaliser(`${(mots[0] || '?').charAt(0)}${mots[1] ? mots[1].charAt(0) : ''}`).toUpperCase()
}

// Formations dont le nom contient la recherche, sans tenir compte des majuscules ni des accents
export function filtrerFormations(formations, recherche) {
  const cherche = normaliser(recherche.trim())
  return cherche ? formations.filter((f) => normaliser(f.intitule).includes(cherche)) : formations
}

// Bibliothèque « Créer un document » (RG-M30) : élément créé à partir de zéro pour une formation, pas encore enregistré
// (RG-M33), puis document créé enregistré (RG-M31)
export const lienNouveauDocumentFormation = (formation) => `${lienDossier(formation)}/documents/nouveau`
export const lienDocumentFormation = (formation, id) => `${lienDossier(formation)}/documents/${id}`
export const lienNouveauFormulaireFormation = (formation, type) => `${lienDossier(formation)}/${type === 'QUIZ' ? 'quiz' : 'questionnaires'}/nouveau`

// SCRUM-275 : nombre d'une tuile de l'accueil : « 1 modèle », « 9 modèles », « 0 quiz »
export const texteNombre = (nombre, [singulier, pluriel]) => `${nombre} ${nombre === 1 ? singulier : pluriel}`

// Rubriques de la Bibliothèque (RG29)
// SCRUM-275 : `mot` : le mot du nombre (singulier, pluriel) ; `couleur` : couleur de la carte (vert, bleu, violet)
// Accueil-Bibliotheque-nouveau : une phrase, des exemples en pastilles et le lien du bas (`voir`, `creer` si 0)
// SCRUM-284 : partagées avec « Choisir dans mes modèles » (fiche session, `type` : type des éléments de la rubrique)
export const RUBRIQUES = [
  { libelle: 'Documents types', lien: LIEN_DOCUMENTS_TYPES, type: 'DOCUMENT', icone: 'doc', mot: ['modèle', 'modèles'], couleur: 'vert',
    texte: 'Les documents officiels de vos formations, déjà conformes Qualiopi.',
    exemples: ['Convention', 'Contrat', 'Convocation', 'Attestation'], voir: 'Voir les documents' },
  { libelle: 'Questionnaires', lien: LIEN_QUESTIONNAIRES, type: 'QUESTIONNAIRE', icone: 'questionnaire', mot: ['questionnaire', 'questionnaires'],
    couleur: 'bleu', texte: 'Pour recueillir l’avis des apprenants, des clients et des financeurs.',
    exemples: ['Analyse du besoin', 'Satisfaction à chaud', 'À froid'], voir: 'Voir les questionnaires' },
  { libelle: 'Quiz', lien: LIEN_QUIZ, type: 'QUIZ', icone: 'quiz', mot: ['quiz', 'quiz'], couleur: 'violet',
    texte: 'Pour évaluer les acquis en début et en fin de formation.',
    exemples: ['Positionnement', 'Évaluation finale'], voir: 'Voir les quiz', creer: 'Créer un premier quiz' },
]
