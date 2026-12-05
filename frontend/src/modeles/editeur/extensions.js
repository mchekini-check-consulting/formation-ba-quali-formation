// SCRUM-213 : blocs TipTap propres aux modèles de documents, pour qu'un modèle d'origine ouvert puis enregistré
// garde sa mise en page : variables {{code}}, en-tête (LOGO + coordonnées de l'organisme), texte conditionnel,
// marge haute des paragraphes. Rien n'est injecté en HTML : l'affichage passe par createElement / textContent.
import { TableKit } from '@tiptap/extension-table'
import { Extension, Mark, Node } from '@tiptap/react'
import { TextAlign } from '@tiptap/extension-text-align'
import { Color, TextStyle } from '@tiptap/extension-text-style'
import { Plugin } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { SIGNATAIRES, zonesSignature } from '../signature/reglesSignature'

const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/
const CODE = /^[A-Za-z0-9_]+$/
const MARGE = /^\d{1,3}px$/

// Étiquette bleue d'une variable : son libellé (le code si elle est inconnue), le code en info-bulle
function etiquette(code, libelles) {
  const span = document.createElement('span')
  span.className = 'doc-variable'
  span.title = `{{${code}}}`
  span.textContent = libelles[code] || code
  return span
}

// Texte avec des {{code}} -> le texte tel quel, chaque variable en étiquette
function afficherTexte(parent, texte, libelles) {
  texte.split(VARIABLE).forEach((morceau, i) => {
    if (i % 2) parent.append(etiquette(morceau, libelles))
    else if (morceau) parent.append(morceau)
  })
}

// Variable du document : étiquette insécable (SCRUM-214 : insertion depuis le panneau) ; enregistrée en {{code}}
export const Variable = Node.create({
  name: 'variable',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions: () => ({ libelles: {} }),
  addAttributes: () => ({ code: { default: null } }),
  parseHTML: () => [{
    tag: 'span[data-variable]',
    getAttrs: (el) => (CODE.test(el.dataset.variable) ? { code: el.dataset.variable } : false),
  }],
  renderHTML: ({ node }) => ['span', { 'data-variable': node.attrs.code }, `{{${node.attrs.code}}}`],
  addNodeView() {
    return ({ node }) => {
      const dom = etiquette(node.attrs.code, this.options.libelles)
      dom.setAttribute('contenteditable', 'false')
      return { dom }
    }
  },
})

// En-tête des modèles d'origine (<div class="eh">) : LOGO à gauche, coordonnées de l'organisme (variables) à
// droite. Conservé tel quel dans cette US : il ne contient que des informations de Paramètres (SCRUM-221).
export const EnTete = Node.create({
  name: 'enTete',
  group: 'block',
  atom: true,
  addOptions: () => ({ libelles: {} }),
  addAttributes: () => ({ logo: { default: 'LOGO' }, lignes: { default: [] } }),
  parseHTML: () => [{
    tag: 'div.eh',
    getAttrs: (el) => {
      const [logo, bloc] = el.children
      const lignes = ['']
      for (const n of bloc?.childNodes || []) {
        if (n.nodeName === 'BR') lignes.push('')
        else lignes[lignes.length - 1] += n.textContent
      }
      return { logo: logo?.textContent || '', lignes }
    },
  }],
  renderHTML: ({ node }) => ['div', { class: 'eh' }, ['span', { class: 'logo-ph' }, node.attrs.logo],
    ['span', {}, ...node.attrs.lignes.flatMap((l, i) => (i ? [['br'], l] : [l])).filter((m) => m !== '')]],
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div')
      dom.className = 'doc-entete'
      dom.setAttribute('contenteditable', 'false')
      const logo = document.createElement('span')
      logo.className = 'doc-logo'
      logo.textContent = node.attrs.logo
      const bloc = document.createElement('span')
      node.attrs.lignes.forEach((ligne, i) => {
        if (i) bloc.append(document.createElement('br'))
        afficherTexte(bloc, ligne, this.options.libelles)
      })
      dom.append(logo, bloc)
      return { dom }
    }
  },
})

// Texte conditionnel des modèles d'origine (« Si salarié : … », <em class="cond">), affiché en gris
export const Conditionnel = Mark.create({
  name: 'conditionnel',
  parseHTML: () => [{ tag: 'em.cond', priority: 60 }],
  renderHTML: () => ['em', { class: 'cond' }, 0],
})

// Marge haute des paragraphes et titres (style="margin-top:18px" des modèles d'origine)
export const MargeHaute = Extension.create({
  name: 'margeHaute',
  addGlobalAttributes: () => [{
    types: ['paragraph', 'heading'],
    attributes: {
      margeHaute: {
        default: null,
        parseHTML: (el) => (MARGE.test(el.style.marginTop) ? el.style.marginTop : null),
        renderHTML: (a) => (a.margeHaute ? { style: `margin-top:${a.margeHaute}` } : {}),
      },
    },
  }],
})

// SCRUM-249 : zones de signature en bas du document (<div class="sigz">), bloc protégé (RG-M16) : ni modifiable ni
// supprimable dans le texte ; seule la carte « Signature électronique » l'ajoute, le met à jour ou le retire
// (transaction marquée SIGNATURE). Enregistré avec ses variables {{code}} : l'aperçu et les documents de la session
// les remplissent.
export const SIGNATURE = 'scrum249-signature'
const CODES_SIGNATAIRES = new Set(SIGNATAIRES.map((s) => s.code))

function blocsSignature(doc) {
  let nombre = 0
  doc.descendants((n) => {
    if (n.type.name === 'zonesSignature') nombre += 1
    return n.type.name !== 'zonesSignature'
  })
  return nombre
}

export const ZonesSignature = Node.create({
  name: 'zonesSignature',
  group: 'block',
  atom: true,
  selectable: false,
  draggable: false,
  addOptions: () => ({ libelles: {} }),
  addAttributes: () => ({ signataires: { default: ['organisme'], rendered: false }, ordre: { default: 'libre', rendered: false } }),
  parseHTML: () => [{
    tag: 'div.sigz',
    getAttrs: (el) => ({
      signataires: (el.dataset.signataires || '').split(',').filter((c) => CODES_SIGNATAIRES.has(c)),
      ordre: el.dataset.ordre === 'ordonne' ? 'ordonne' : 'libre',
    }),
  }],
  renderHTML: ({ node }) => {
    const { titre, zones } = zonesSignature(node.attrs.signataires, node.attrs.ordre)
    return ['div', { class: 'sigz', 'data-signataires': node.attrs.signataires.join(','), 'data-ordre': node.attrs.ordre },
      ['p', { class: 'sigz-h' }, titre],
      ['div', { class: 'sigz-g' }, ...zones.map((z) => ['div', { class: 'sgb' },
        ['p', { class: 'sgt' }, z.numero ? `${z.numero}. ${z.zone}` : z.zone],
        ['p', { class: 'sgw' }, ...z.lignes.flatMap((l, i) => (i ? [['br'], l] : [l]))],
        ['p', { class: 'sgl' }, 'Signature']])]]
  },
  addNodeView() {
    return ({ node }) => {
      const { titre, zones } = zonesSignature(node.attrs.signataires, node.attrs.ordre)
      const dom = document.createElement('div')
      dom.className = 'doc-sigz'
      dom.setAttribute('contenteditable', 'false')
      dom.setAttribute('aria-label', 'Zones de signature')
      const entete = document.createElement('p')
      entete.className = 'doc-sigz-h'
      entete.textContent = titre
      const grille = document.createElement('div')
      grille.className = 'doc-sigz-g'
      for (const z of zones) {
        const zone = document.createElement('div')
        zone.className = 'doc-sgb'
        zone.setAttribute('aria-label', `Zone de signature : ${z.zone}`)
        const tete = document.createElement('p')
        tete.className = 'doc-sgt'
        tete.textContent = z.numero ? `${z.numero}. ${z.zone}` : z.zone
        const qui = document.createElement('p')
        qui.className = 'doc-sgw'
        z.lignes.forEach((l, i) => {
          if (i) qui.append(document.createElement('br'))
          afficherTexte(qui, l, this.options.libelles)
        })
        const ligne = document.createElement('p')
        ligne.className = 'doc-sgl'
        ligne.textContent = 'Signature'
        zone.append(tete, qui, ligne)
        grille.append(zone)
      }
      dom.append(entete, grille)
      return { dom }
    }
  },
  // RG-M16 : une modification du texte ne peut pas faire disparaître le bloc
  addProseMirrorPlugins: () => [new Plugin({
    filterTransaction: (tr, etat) => !tr.docChanged || Boolean(tr.getMeta(SIGNATURE))
      || blocsSignature(tr.doc) >= blocsSignature(etat.doc),
  })],
})

// SCRUM-249 : place (ou retire, `reglage` null) le bloc de signature tout en bas du document ; hors de l'historique
// (Ctrl+Z ne le retire pas : c'est la carte qui décide)
export function appliquerSignature(editor, reglage) {
  const { state } = editor
  const tr = state.tr
  const blocs = []
  state.doc.descendants((n, position) => {
    if (n.type.name === 'zonesSignature') blocs.push({ position, taille: n.nodeSize })
    return n.type.name !== 'zonesSignature'
  })
  blocs.reverse().forEach((b) => tr.delete(b.position, b.position + b.taille))
  if (reglage) {
    tr.insert(tr.doc.content.size, state.schema.nodes.zonesSignature.create({ signataires: reglage.signataires, ordre: reglage.ordre }))
  }
  editor.view.dispatch(tr.setMeta(SIGNATURE, true).setMeta('addToHistory', false))
}

// SCRUM-267 (RG-E49) : tableau des signatures de la feuille d'émargement (<div class="emtab">{{emargement_tableau}}</div>),
// bloc protégé : le logiciel y met toujours lui-même le tableau des apprenants et celui du formateur ; dans l'éditeur,
// un exemple de ces deux tableaux. Il ne peut pas être supprimé en modifiant le texte.
function nombreDeNoeuds(doc, nom) {
  let nombre = 0
  doc.descendants((n) => {
    if (n.type.name === nom) nombre += 1
    return n.type.name !== nom
  })
  return nombre
}

function tableauExemple(titre, lignes) {
  const table = document.createElement('table')
  const tete = table.insertRow()
  for (const texte of [titre, 'Signature']) {
    const th = document.createElement('th')
    th.textContent = texte
    tete.append(th)
  }
  for (let i = 0; i < lignes; i += 1) {
    const ligne = table.insertRow()
    ligne.insertCell().textContent = 'Nom Prénom'
    ligne.insertCell()
  }
  return table
}

export const TableauEmargement = Node.create({
  name: 'tableauEmargement',
  group: 'block',
  atom: true,
  selectable: false,
  draggable: false,
  parseHTML: () => [{ tag: 'div.emtab' }],
  renderHTML: () => ['div', { class: 'emtab' }, ['p', {}, '{{emargement_tableau}}']],
  addNodeView() {
    return () => {
      const dom = document.createElement('div')
      dom.className = 'doc-emtab'
      dom.setAttribute('contenteditable', 'false')
      dom.setAttribute('aria-label', 'Tableau d’émargement, rempli automatiquement à chaque demi-journée')
      const tete = document.createElement('p')
      tete.className = 'doc-emtab-h'
      tete.textContent = 'Tableau d’émargement · rempli automatiquement à chaque demi-journée'
      dom.append(tete, tableauExemple('Apprenant', 2), tableauExemple('Formateur', 1))
      return { dom }
    }
  },
  addProseMirrorPlugins: () => [new Plugin({
    filterTransaction: (tr, etat) => !tr.docChanged
      || nombreDeNoeuds(tr.doc, 'tableauEmargement') >= nombreDeNoeuds(etat.doc, 'tableauEmargement'),
  })],
})

// L'éditeur (même éditeur pour un modèle générique et un modèle de la formation, SCRUM-219) :
// Titre 1 = grand titre du document (h1), Titre 2 = titres des articles (h3)
export const extensionsEditeur = (libelles = {}) => [
  StarterKit.configure({
    heading: { levels: [1, 3] }, link: false, code: false, codeBlock: false, horizontalRule: false, trailingNode: false,
  }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  TextStyle,
  Color,
  Variable.configure({ libelles }),
  EnTete.configure({ libelles }),
  ZonesSignature.configure({ libelles }),
  Conditionnel,
  MargeHaute,
  TableKit, // SCRUM-267 : tableaux (Formation / Date / Horaires / Lieu de la feuille d'émargement)
  TableauEmargement,
]

// Contenu enregistré -> éditeur : chaque {{code}} du texte devient une variable (élément span[data-variable])
export function versEditeur(contenu) {
  const corps = new DOMParser().parseFromString(contenu || '', 'text/html').body
  const textes = []
  const parcours = document.createTreeWalker(corps, NodeFilter.SHOW_TEXT)
  while (parcours.nextNode()) textes.push(parcours.currentNode)
  for (const t of textes) {
    const morceaux = t.textContent.split(VARIABLE)
    if (morceaux.length === 1) continue
    t.replaceWith(...morceaux.map((m, i) => {
      if (i % 2 === 0) return m
      const span = document.createElement('span')
      span.dataset.variable = m
      span.textContent = `{{${m}}}`
      return span
    }))
  }
  return corps.innerHTML
}

// Éditeur -> contenu enregistré : chaque variable redevient {{code}} dans le texte
export function depuisEditeur(html) {
  const corps = new DOMParser().parseFromString(html, 'text/html').body
  for (const span of corps.querySelectorAll('span[data-variable]')) span.replaceWith(`{{${span.dataset.variable}}}`)
  return corps.innerHTML
}
