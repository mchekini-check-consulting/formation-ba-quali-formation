// SCRUM-242 « Importer son propre questionnaire ou quiz (Word ou Excel) » : règles de l'écran, sans affichage.
import { TAILLE_MAX_WORD } from '../editeur/fichierWord'

// RG69 : Word (.docx) ou Excel (.xlsx), 10 Mo maximum (le backend vérifie aussi)
export const FORMAT_FORMULAIRE_REFUSE = 'Format non accepté. Importez un fichier Word (.docx) ou Excel (.xlsx).'
export const FORMULAIRE_TROP_VOLUMINEUX = 'Le fichier dépasse 10 Mo.'
export const FICHIER_MANQUANT = 'Choisissez un fichier Word ou Excel.'
export const ACCEPTE_FORMULAIRE = '.docx,.xlsx'
const TITRES_PAR_DEFAUT = ['Nouveau questionnaire', 'Nouveau quiz']

// Le message à afficher, ou null si le fichier convient
export function verifierFichierFormulaire(fichier) {
  const nom = fichier.name.toLowerCase()
  if (!nom.endsWith('.docx') && !nom.endsWith('.xlsx')) return FORMAT_FORMULAIRE_REFUSE
  if (fichier.size > TAILLE_MAX_WORD) return FORMULAIRE_TROP_VOLUMINEUX
  return null
}

// RG69 : l'import remplace les parties et les questions, et l'introduction si le fichier en contient une ; le titre
// ne change que s'il vaut encore « Nouveau questionnaire / Nouveau quiz » (il prend alors celui du fichier)
export function appliquerImport({ contenu, nom }, resultat) {
  const nouveauTitre = resultat.titre && TITRES_PAR_DEFAUT.includes(String(nom).trim())
  return {
    contenu: { ...contenu, introduction: resultat.introduction || contenu.introduction, sections: resultat.sections },
    nom: nouveauTitre ? resultat.titre : nom,
  }
}

// RG72 : bandeau après l'import
export const messageImport = (fichier, n) => `« ${fichier} » importé : ${n} question${n > 1 ? 's' : ''}.`

// Fenêtre « Importer un quiz » : le nom saisi, sinon le titre du fichier, sinon le nom du fichier sans extension
export const titreImporte = (nom, resultat, fichier) => nom.trim() || resultat.titre || fichier.replace(/\.[^.]+$/, '')
