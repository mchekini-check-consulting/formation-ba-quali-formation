import { createElement, Fragment } from 'react'

// Affichage d'un modèle de document (HTML, variables écrites {{code}}) sans jamais injecter son HTML dans la page :
// seules les balises de mise en forme sont reproduites, sans attribut (ni lien, ni image, ni événement, ni script).
// Indispensable dès que chaque organisme pourra écrire dans ses modèles (SCRUM-213, aucun contrôle du contenu : RG12).
const BALISES = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'p', 'div', 'span', 'br', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote',
  'table', 'thead', 'tbody', 'tr', 'th', 'td']) // SCRUM-267 : tableaux (feuille d'émargement)
const IGNOREES = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript'])
// Classes de mise en page des modèles d'origine : en-tête, emplacement du logo, texte conditionnel ; SCRUM-249 : zones
// de signature en bas du document (bloc, titre, grille, zone, nom de la zone, signataire, ligne « Signature »)
const CLASSES = { eh: 'doc-entete', 'logo-ph': 'doc-logo', cond: 'doc-cond',
  sigz: 'doc-sigz', 'sigz-h': 'doc-sigz-h', 'sigz-g': 'doc-sigz-g', sgb: 'doc-sgb', sgt: 'doc-sgt', sgw: 'doc-sgw', sgl: 'doc-sgl',
  emtab: 'doc-emtab' } // SCRUM-267 : tableau d'émargement de la feuille
const ALIGNEMENTS = new Set(['left', 'center', 'right', 'justify'])
// Couleur du texte choisie dans l'éditeur (SCRUM-213) : seulement une vraie couleur, jamais une adresse ou une expression
const COULEUR = /^(#[0-9a-f]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\))$/i
const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/

// Texte : chaque {{code}} devient une étiquette avec le libellé de la variable (le code si elle est inconnue)
function texte(contenu, libelles, cle) {
  const morceaux = contenu.split(VARIABLE)
  if (morceaux.length === 1) return contenu
  return morceaux.map((m, i) => (i % 2
    ? <span key={`${cle}.${i}`} className="doc-variable" title={`{{${m}}}`}>{libelles[m] || m}</span>
    : m))
}

// Seuls attributs gardés : les classes connues, l'alignement, la marge haute et la couleur du texte
function proprietes(element, cle) {
  const props = { key: cle }
  const classes = [...element.classList].map((c) => CLASSES[c]).filter(Boolean)
  if (classes.length) props.className = classes.join(' ')
  const style = {}
  if (ALIGNEMENTS.has(element.style.textAlign)) style.textAlign = element.style.textAlign
  if (/^\d{1,3}px$/.test(element.style.marginTop)) style.marginTop = element.style.marginTop
  if (COULEUR.test(element.style.color)) style.color = element.style.color
  if (Object.keys(style).length) props.style = style
  // SCRUM-267 : fusion de cases d'un tableau (nombre de 1 à 20, rien d'autre)
  for (const [attribut, prop] of [['colspan', 'colSpan'], ['rowspan', 'rowSpan']]) {
    const valeur = Number(element.getAttribute(attribut))
    if (Number.isInteger(valeur) && valeur > 1 && valeur <= 20) props[prop] = valeur
  }
  return props
}

function noeud(n, libelles, cle) {
  if (n.nodeType === Node.TEXT_NODE) return texte(n.textContent, libelles, cle)
  if (n.nodeType !== Node.ELEMENT_NODE) return null
  const balise = n.tagName.toLowerCase()
  if (IGNOREES.has(balise)) return null
  if (balise === 'br') return <br key={cle} />
  const enfants = [...n.childNodes].map((e, i) => noeud(e, libelles, `${cle}.${i}`))
  // Balise non prévue (lien, image…) : seulement son texte
  if (!BALISES.has(balise)) return <Fragment key={cle}>{enfants}</Fragment>
  return createElement(balise, proprietes(n, cle), ...enfants)
}

// SCRUM-211 (CA2) : le document tel qu'il sera imprimé, variables en étiquettes
export function DocumentModele({ contenu, variables = [], nom = 'Document' }) {
  const libelles = Object.fromEntries(variables.map((v) => [v.code, v.libelle]))
  const corps = new DOMParser().parseFromString(contenu || '', 'text/html').body
  return (
    <article className="doc-feuille" aria-label={nom}>
      {[...corps.childNodes].map((n, i) => noeud(n, libelles, String(i)))}
    </article>
  )
}
