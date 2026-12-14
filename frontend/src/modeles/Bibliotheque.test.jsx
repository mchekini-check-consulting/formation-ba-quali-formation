import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { adresseBibliotheque, filtrerFormations, initiales, texteNombre } from './bibliotheque'
import { listerBibliotheque } from './serviceApi'
import { ART_COL, themeDe } from '../formations/themes'

// SCRUM-234 « Passer de « Modèles » à « Bibliothèque » » : GET /bibliotheque/ simulé, compte connecté (GET /auth/moi)
const EXCEL = { id: 1, intitule: 'Excel intermédiaire' }
const AGILE = { id: 2, intitule: 'Gestion de projet agile' }
const ok = (json) => ({ ok: true, status: 200, json: async () => json })

function simulerBackend(bibliotheque = ok({ formations: [EXCEL] })) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (/\/formations\/\d+\/formulaires\/$/.test(url)) return ok({ formulaires: [] }) // SCRUM-240 : aucune copie
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/bibliotheque/')) return bibliotheque
    if (/\/formations\/1\/modeles\/$/.test(url)) return ok({ formation: EXCEL, modeles: [{ id: 1, type: 'CONVOCATION', nom: 'Convocation', statut: 'FORMATION', contenu: '<p>Convocation</p>', variables: [], identique_generique: true }] })
    if (url.endsWith('/modeles/')) return ok({ modeles: [] })
    if (url.includes('/formulaires/?type=')) return ok({ formulaires: [] })
    return ok([])
  }))
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher(adresse) {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return router
}
const filAriane = () => screen.getByRole('navigation', { name: "Fil d'Ariane" })
const rubriques = () => screen.getByRole('navigation', { name: 'Rubriques de la Bibliothèque' })
const formations = (nombre) => Array.from({ length: nombre }, (_, i) => ({ id: i + 10, intitule: `Formation ${String(i + 1).padStart(2, '0')}` }))

describe('Bibliothèque (SCRUM-234)', () => {
  it('CA1 : « Bibliothèque » dans le menu ouvre l’accueil ; plus de message « Pensez à remplir… »', async () => {
    simulerBackend()
    const router = afficher('/tableau-de-bord')
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Menu principal' })).getByRole('link', { name: 'Bibliothèque' }))

    expect(await screen.findByRole('heading', { level: 2, name: 'Vos documents sont prêts' })).toBeTruthy()
    // Harmonisation sur Sessions : le titre de la page « Bibliothèque » est dans la barre du haut
    expect(document.querySelector('.topbar-page h1').textContent).toBe('Bibliothèque')
    expect(router.state.location.pathname).toBe('/bibliotheque')
    expect(within(rubriques()).getAllByRole('link').map((l) => l.querySelector('b').textContent)).toEqual(['Documents types', 'Questionnaires', 'Quiz'])
    // RG13 : plus de message sur les informations de l'organisme dans la Bibliothèque
    expect(screen.queryByText(/Pensez à remplir|informations de votre organisme/)).toBeNull()
  })

  it('RG29 : un clic sur une rubrique l’ouvre, avec le fil d’Ariane « Bibliothèque › … » ; Questionnaires et Quiz sont vides', async () => {
    simulerBackend()
    for (const [rubrique, adresse] of [['Documents types', '/bibliotheque/documents-types'],
      ['Questionnaires', '/bibliotheque/questionnaires'], ['Quiz', '/bibliotheque/quiz']]) {
      const router = afficher('/bibliotheque')
      fireEvent.click(within(rubriques()).getByRole('link', { name: new RegExp(`^${rubrique}`) }))
      expect(router.state.location.pathname).toBe(adresse)
      expect(filAriane().textContent).toBe(`Bibliothèque › ${rubrique}`)
      expect(screen.getByRole('heading', { level: 1, name: 'Bibliothèque' })).toBeTruthy()
      cleanup()
    }
  })

  it('« ← Retour » et « Bibliothèque » du fil d’Ariane ramènent à la Bibliothèque', async () => {
    simulerBackend()
    let router = afficher('/bibliotheque/questionnaires')
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    expect(router.state.location.pathname).toBe('/bibliotheque')
    cleanup()
    router = afficher('/bibliotheque/quiz')
    fireEvent.click(within(filAriane()).getByRole('link', { name: 'Bibliothèque' }))
    expect(router.state.location.pathname).toBe('/bibliotheque')
  })

  it('CA2 : une formation avec un modèle propre apparaît en tuile carrée (initiales et nom) dans « Formations »', async () => {
    simulerBackend(ok({ formations: [EXCEL, AGILE] }))
    afficher('/bibliotheque')
    const tuile = await screen.findByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire' })
    expect(screen.getByRole('heading', { level: 2, name: /^Formations/ })).toBeTruthy()
    expect(tuile.querySelector('.bib-tuile-initiales').textContent).toBe('EI')
    expect(tuile.querySelector('.bib-tuile-nom').textContent).toBe('Excel intermédiaire')
    expect(screen.getByRole('link', { name: 'Ouvrir le dossier Gestion de projet agile' }).querySelector('.bib-tuile-initiales').textContent).toBe('GP')
    // 12 formations ou moins : pas de recherche (RG37)
    expect(screen.queryByRole('searchbox', { name: 'Rechercher une formation' })).toBeNull()
  })

  it('RG30 : un clic sur une tuile ouvre le dossier de la formation (« Bibliothèque › Nom de la formation »)', async () => {
    simulerBackend()
    const router = afficher('/bibliotheque')
    fireEvent.click(await screen.findByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire' }))
    expect(router.state.location.pathname).toBe('/bibliotheque/formations/1')
    expect((await screen.findByRole('navigation', { name: "Fil d'Ariane" })).textContent).toBe('Bibliothèque › Excel intermédiaire')
  })

  it('RG60, RG-M01 : aucune formation avec un élément propre : seulement la carte « Créer un document »', async () => {
    simulerBackend(ok({ formations: [] }))
    afficher('/bibliotheque')
    expect(await screen.findByRole('link', { name: 'Documents types' })).toBeTruthy()
    await vi.waitFor(() => expect(screen.queryByText('Chargement des formations…')).toBeNull())
    expect(screen.getByRole('button', { name: /Créer un document/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Ouvrir le dossier/ })).toBeNull()
  })

  it('CA3 / RG37 : plus de 12 formations : « Rechercher une formation », sans majuscules ni accents', async () => {
    simulerBackend(ok({ formations: [...formations(11), EXCEL, AGILE] }))
    afficher('/bibliotheque')
    const recherche = await screen.findByRole('searchbox', { name: 'Rechercher une formation' })
    expect(screen.getAllByRole('link', { name: /^Ouvrir le dossier/ })).toHaveLength(13)

    fireEvent.change(recherche, { target: { value: 'gestion' } })
    expect(screen.getAllByRole('link', { name: /^Ouvrir le dossier/ }).map((l) => l.textContent)).toEqual(['GPGestion de projet agileOuvrir '])
    fireEvent.change(recherche, { target: { value: 'EXCEL' } })
    expect(screen.getAllByRole('link', { name: /^Ouvrir le dossier/ }).map((l) => l.textContent)).toEqual(['EIExcel intermédiaireOuvrir '])
    fireEvent.change(recherche, { target: { value: 'intermediaire' } })
    expect(screen.getAllByRole('link', { name: /^Ouvrir le dossier/ })).toHaveLength(1)
    fireEvent.change(recherche, { target: { value: '' } })
    expect(screen.getAllByRole('link', { name: /^Ouvrir le dossier/ })).toHaveLength(13)
  })

  it('sans connexion : message et lien « Se connecter » à la place des formations', async () => {
    simulerBackend({ ok: false, status: 401, json: async () => ({ code: 'NON_CONNECTE', detail: "Vous n'êtes pas connecté." }) })
    afficher('/bibliotheque')
    const alerte = await screen.findByRole('alert')
    expect(alerte.textContent).toContain("Vous n'êtes pas connecté.")
    expect(within(alerte).getByRole('link', { name: 'Se connecter' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /^Ouvrir le dossier/ })).toBeNull()
  })

  it('anciennes adresses /modeles/... : renvoi vers la même page de la Bibliothèque', async () => {
    simulerBackend()
    for (const [ancienne, nouvelle] of [['/modeles', '/bibliotheque'], ['/modeles/formations', '/bibliotheque'],
      ['/modeles/generiques', '/bibliotheque/documents-types'], ['/modeles/formations/1', '/bibliotheque/formations/1']]) {
      const router = afficher(ancienne)
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(nouvelle))
      cleanup()
    }
  })
})

describe('Tuiles des formations (bibliotheque.js)', () => {
  it('initiales : 2 premiers mots significatifs, sans « de, du, la, le, les, et, en, à », sans accent', () => {
    expect(initiales('Gestion de projet agile')).toBe('GP')
    expect(initiales('Excel intermédiaire')).toBe('EI')
    expect(initiales('Les bases de l’anglais')).toBe('BA')
    expect(initiales('Écriture')).toBe('E')
    expect(initiales('')).toBe('?')
  })

  it('recherche : « gestion » trouve « Gestion de projet agile », « EXCEL » trouve « Excel intermédiaire »', () => {
    expect(filtrerFormations([EXCEL, AGILE], 'gestion')).toEqual([AGILE])
    expect(filtrerFormations([EXCEL, AGILE], 'EXCEL')).toEqual([EXCEL])
    expect(filtrerFormations([EXCEL, AGILE], '  ')).toEqual([EXCEL, AGILE])
  })

  it('anciennes adresses', () => {
    expect(adresseBibliotheque('/modeles/')).toBe('/bibliotheque')
    expect(adresseBibliotheque('/modeles/generiques/convocation')).toBe('/bibliotheque/documents-types/convocation')
    expect(adresseBibliotheque('/modeles/formations/3/convocation/nouveau')).toBe('/bibliotheque/formations/3/convocation/nouveau')
  })
})

describe('listerBibliotheque', () => {
  it('serveur injoignable : message compréhensible', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(listerBibliotheque()).rejects.toMatchObject({ code: 'RESEAU', message: expect.stringContaining('Le serveur ne répond pas') })
  })

  it('autre erreur sans détail : message par défaut', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => { throw new SyntaxError('pas du JSON') } })))
    await expect(listerBibliotheque()).rejects.toMatchObject({ code: 'ERREUR', message: 'Les modèles n’ont pas pu être chargés. Réessayez.' })
  })
})

describe('Rubriques sans titre affiché (demande de la BA)', () => {
  it.each(['/bibliotheque/documents-types', '/bibliotheque/questionnaires', '/bibliotheque/quiz', '/bibliotheque/formations/1'])(
    '%s : « Bibliothèque » n’est plus affiché en titre (gardé pour les lecteurs d’écran)', async (adresse) => {
      simulerBackend()
      afficher(adresse)
      expect((await screen.findByRole('heading', { level: 1, name: 'Bibliothèque' })).className).toBe('sr-only')
      expect(document.querySelector('.page-head')).toBeNull()
    })
})

// SCRUM-275 : nouvel accueil : petit titre et une phrase, sans « ← Retour » ; 3 grandes tuiles (icône, nom, nombre) ;
// titre « Formations » visible. Les nombres viennent des listes des rubriques (GET /modeles/, /formulaires/?type=…).
const CSS = readFileSync(resolve(process.cwd(), 'src/styles/modeles.css'), 'utf-8')
// Contenu d'une règle du fichier de styles (sélecteur exact, en début de ligne ou après une autre règle)
function regle(selecteur) {
  const debut = [`\n${selecteur}{`, `}${selecteur}{`].map((m) => CSS.indexOf(m)).find((i) => i >= 0)
  if (debut === undefined) return ''
  const ouverture = CSS.indexOf('{', debut + 1)
  return CSS.slice(ouverture + 1, CSS.indexOf('}', ouverture))
}

function simulerNombres({ documents = 9, questionnaires = 8, quiz = 0, enPanne = null, bibliotheque = [EXCEL] } = {}) {
  const liste = (n, cle) => ok({ [cle]: Array.from({ length: n }, (_, i) => ({ id: i + 1, nom: `Élément ${i + 1}` })) })
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/bibliotheque/')) return ok({ formations: bibliotheque })
    if (enPanne && url.includes(enPanne)) return { ok: false, status: 500, json: async () => ({}) }
    if (/\/formations\/1\/modeles\/$/.test(url)) return ok({ formation: EXCEL, modeles: [] })
    if (url.endsWith('/modeles/')) return liste(documents, 'modeles')
    if (url.endsWith('/formulaires/?type=QUESTIONNAIRE')) return liste(questionnaires, 'formulaires')
    if (url.endsWith('/formulaires/?type=QUIZ')) return liste(quiz, 'formulaires')
    if (/\/formations\/\d+\/formulaires\/$/.test(url)) return ok({ formulaires: [] })
    return ok([])
  }))
}
const tuiles = () => within(rubriques()).getAllByRole('link')

describe('Accueil de la Bibliothèque (SCRUM-275)', () => {
  it('CA1 : bandeau « BIBLIOTHÈQUE » / « Vos documents sont prêts » et la phrase, sans « ← Retour » (Accueil-Bibliotheque-nouveau)', async () => {
    simulerNombres({ bibliotheque: [{ ...EXCEL, nombre_documents: 2 }, { ...AGILE, nombre_documents: 1 }] })
    afficher('/bibliotheque')
    const titre = await screen.findByRole('heading', { level: 2, name: 'Vos documents sont prêts' })
    expect(titre.className).not.toContain('sr-only')
    expect(titre.previousElementSibling.textContent).toBe('Bibliothèque')
    expect(titre.previousElementSibling.className).toBe('bib-entete-surtitre')
    // Bibliotheque-v3 : la phrase devient une ligne de pastilles, les nombres calculés en gras
    await waitFor(() => expect([...document.querySelectorAll('.bib-pastille')].map((e) => e.textContent))
      .toEqual(['9 documents types', '8 questionnaires', '2 formations', 'Remplis automatiquement à chaque session']))
    // Bibliotheque-nouvelle : fond gris perle, bordure fine, coins de 20 px, sans liseré de couleur
    expect(regle('.bib-entete')).toContain('background:linear-gradient(180deg,var(--bib-fond),var(--bib-fond2))')
    expect(regle('.modeles')).toContain('--bib-fond:#F8FAFC;--bib-fond2:#F1F5F9;--bib-bord:#E2E8F0')
    expect(regle('.bib-entete')).toContain('border:1px solid var(--bib-bord)')
    expect(regle('.bib-entete')).toContain('border-radius:20px')
    expect(regle('.bib-entete')).not.toContain('border-left')
    expect(regle('.bib-entete h2')).toContain('font-size:calc(20 * var(--px-texte))')
    expect(regle('.bib-entete h2')).toContain('font-weight:700')
    expect(regle('.modeles')).toContain('--bib-titre:#0F172A')
    const pastille = regle('.bib-pastille')
    for (const morceau of ['border-radius:999px', 'background:var(--bib-fond)', 'border:1px solid var(--bib-bord)',
      'color:var(--bib-pastille)', 'font-size:calc(13 * var(--px-texte))']) expect(pastille).toContain(morceau)
    expect(regle('.modeles')).toContain('--bib-pastille:#334155')
    expect(regle('.bib-pastilles')).toContain('flex-wrap:wrap') // passent à la ligne sur petit écran
    expect(regle('.bib-pastilles')).toContain('gap:8px')
    expect(regle('.bib-pastille-auto')).toContain('background:#ECFDF5;border-color:#A7F3D0;color:#065F46')
    // trame de petits points vert pâle sur la droite (carreaux de 18 px), qui s'efface vers la gauche ; grands cercles légers
    expect(regle('.bib-entete::before')).toContain('rgba(15,118,110,.12)')
    expect(regle('.bib-entete::before')).toContain('background-size:18px 18px')
    expect(regle('.bib-entete::before')).toContain('mask-image:linear-gradient(90deg,transparent 40%,#000 85%)')
    expect(regle('.bib-entete::after')).toContain('border-radius:50%')
    expect(regle('.bib-entete-surtitre')).toContain('color:#0F766E')
    expect(regle('.bib-entete-surtitre::before')).toContain('border-radius:50%;background:#0F766E')
    expect(regle('.bib-entete-surtitre')).toContain('text-transform:uppercase')
    expect(regle('.bib-entete-surtitre')).toContain('font-size:calc(11 * var(--px-texte))')
    expect(within(titre.closest('header')).queryByRole('button')).toBeNull() // pas de bouton dans le bandeau
    expect(screen.queryByRole('button', { name: '← Retour' })).toBeNull()
  })

  it('CA2 : 3 tuiles sur une ligne, avec icône, nom et nombre (SCRUM-276 : puis « Ouvrir → »)', async () => {
    simulerNombres()
    afficher('/bibliotheque')
    await screen.findByRole('link', { name: 'Documents types, 9 modèles' })
    expect(tuiles().map((t) => t.querySelector('.bib-rubrique-haut').textContent)).toEqual(['9 modèles', '8 questionnaires', '0 quiz'])
    expect(tuiles().map((t) => t.querySelector('b').textContent)).toEqual(['Documents types', 'Questionnaires', 'Quiz'])
    expect(tuiles().map((t) => t.querySelector('.bib-rubrique-ic').className))
      .toEqual(['bib-rubrique-ic bib-ic-vert', 'bib-rubrique-ic bib-ic-bleu', 'bib-rubrique-ic bib-ic-violet'])
    tuiles().forEach((t) => expect(t.querySelector('svg')).toBeTruthy())
    expect(regle('.bib-rubriques')).toContain('grid-template-columns:repeat(3,minmax(0,1fr))')
  })

  it('CA3 : les nombres viennent des listes des rubriques, singulier si 1', async () => {
    simulerNombres({ documents: 1, questionnaires: 1, quiz: 1 })
    afficher('/bibliotheque')
    await screen.findByRole('link', { name: 'Documents types, 1 modèle' })
    expect(tuiles().map((t) => t.getAttribute('aria-label'))).toEqual(['Documents types, 1 modèle', 'Questionnaires, 1 questionnaire', 'Quiz, 1 quiz'])
    expect(texteNombre(0, ['modèle', 'modèles'])).toBe('0 modèles')
    expect(texteNombre(2, ['quiz', 'quiz'])).toBe('2 quiz')
  })

  it('CA3 : une liste qui ne se charge pas : la tuile reste, sans nombre', async () => {
    simulerNombres({ enPanne: 'type=QUIZ' })
    afficher('/bibliotheque')
    await screen.findByRole('link', { name: 'Documents types, 9 modèles' })
    const quiz = screen.getByRole('link', { name: 'Quiz' })
    expect(quiz.querySelector('.bib-rubrique-nombre')).toBeNull()
    expect(quiz.querySelector('.bib-ouvrir').textContent).toBe('Voir les quiz ')
    expect(quiz.getAttribute('href')).toBe('/bibliotheque/quiz')
  })

  it('CA4 : cliquer n’importe où sur une tuile (icône comprise) ouvre la bonne rubrique', async () => {
    for (const [i, adresse] of [[0, '/bibliotheque/documents-types'], [1, '/bibliotheque/questionnaires'], [2, '/bibliotheque/quiz']]) {
      simulerNombres()
      const router = afficher('/bibliotheque')
      await screen.findByRole('link', { name: 'Documents types, 9 modèles' })
      fireEvent.click(tuiles()[i].querySelector('.bib-rubrique-ic'))
      expect(router.state.location.pathname).toBe(adresse)
      cleanup()
    }
  })

  it('CA5 : au survol, la tuile se soulève avec une ombre (pas si les animations sont réduites)', () => {
    const survol = regle('.bib-rubrique:hover,.bib-tuile:hover')
    expect(survol).toContain('transform:translateY(-2px)')
    expect(survol).toContain('box-shadow')
    expect(CSS).toContain('.bib-rubrique:hover,.bib-tuile:hover{transform:none}')
  })

  it('CA6 : titre « Formations » visible au-dessus de la tuile « Créer un document » et des dossiers, inchangés', async () => {
    simulerNombres()
    afficher('/bibliotheque')
    const dossier = await screen.findByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire' })
    const titre = screen.getByRole('heading', { level: 2, name: /^Formations/ })
    expect(titre.className).toBe('')
    expect(titre.compareDocumentPosition(dossier) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(document.querySelector('.bib-tuiles').firstElementChild.textContent).toBe('Créer un documentpour une formation')
    expect(dossier.textContent).toBe('EIExcel intermédiaireOuvrir ')
  })

  it('CA7 : petit écran : les tuiles passent les unes sous les autres, sans débordement', () => {
    expect(CSS).toContain('@media (max-width:1000px){.bib-rubriques{grid-template-columns:1fr}')
    expect(regle('.bib-rubrique')).toContain('min-width:0')
    expect(regle('.bib-rubrique b')).toContain('overflow-wrap:anywhere')
  })

  it('CA8 : chaque tuile est un lien atteignable au clavier, contour visible, nom lu = rubrique et nombre', async () => {
    simulerNombres()
    afficher('/bibliotheque')
    await screen.findByRole('link', { name: 'Documents types, 9 modèles' })
    tuiles().forEach((t) => {
      expect(t.tagName).toBe('A')
      expect(t.getAttribute('tabindex')).toBeNull()
      t.focus()
      expect(document.activeElement).toBe(t)
    })
    expect(screen.getByRole('link', { name: 'Questionnaires, 8 questionnaires' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Quiz, 0 quiz' })).toBeTruthy()
    expect(regle('.bib-rubrique:focus-visible,.bib-tuile:focus-visible')).toContain('outline:3px solid')
  })

  it('CA9 : les pages intérieures gardent « ← Retour » et le fil d’Ariane', async () => {
    for (const adresse of ['/bibliotheque/documents-types', '/bibliotheque/questionnaires', '/bibliotheque/quiz', '/bibliotheque/formations/1']) {
      simulerNombres({ documents: 0, questionnaires: 0, quiz: 0 })
      afficher(adresse)
      expect(await screen.findByRole('button', { name: '← Retour' })).toBeTruthy()
      expect(filAriane().textContent).toMatch(/^Bibliothèque › /)
      cleanup()
    }
  })
})

// SCRUM-276 (maquette prototype-bibliotheque (1)) : deux cadres blancs « Modèles communs » et « Formations ».
const FORMATIONS_276 = [{ ...EXCEL, nombre_documents: 2 }, { ...AGILE, nombre_documents: 1 },
  { id: 3, intitule: 'Management d’équipe et conduite du changement en entreprise', nombre_documents: 4 }]
const cadre = (titre) => screen.getByRole('heading', { level: 2, name: titre }).closest('section')

describe('Cadres « Modèles communs » et « Formations » (SCRUM-276)', () => {
  it('CA1 : deux cadres, « Modèles communs » puis « Formations », chacun avec son titre et sa phrase', async () => {
    simulerNombres({ bibliotheque: FORMATIONS_276 })
    afficher('/bibliotheque')
    await screen.findByRole('link', { name: /^Ouvrir le dossier Excel/ })
    const communs = cadre('Modèles communs')
    const formationsCadre = cadre(/^Formations/)
    // Accueil-Bibliotheque-nouveau : « Modèles communs » n'est plus un cadre blanc, mais un titre de section avec sa précision
    expect([communs.className, formationsCadre.className]).toEqual(['bib-communs', 'bib-cadre bib-formations'])
    expect(within(communs).getByText('utilisés par toutes vos formations').tagName).toBe('SMALL')
    expect(within(formationsCadre).getByText('Les documents propres à chaque formation.')).toBeTruthy()
    expect(communs.compareDocumentPosition(formationsCadre) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(regle('.bib-cadre')).toContain('border:1px solid var(--line)')
    expect(regle('.bib-cadre')).toContain('border-radius:14px')
    // Bandeau (nouveau fond dégradé) : toujours le titre et les nombres calculés
    expect(screen.getByRole('heading', { level: 2, name: 'Vos documents sont prêts' })).toBeTruthy()
    await waitFor(() => expect([...document.querySelectorAll('.bib-pastille')].map((e) => e.textContent))
      .toEqual(['9 documents types', '8 questionnaires', '3 formations', 'Remplis automatiquement à chaque session']))
    expect([...document.querySelectorAll('.bib-pastille b')].map((b) => b.textContent)).toEqual(['9', '8', '3']) // en gras
    // Bibliotheque-nouvelle : chaque chiffre dans un petit rond de couleur, texte blanc
    expect([...document.querySelectorAll('.bib-pastille b')].map((b) => b.className)).toEqual(['bib-n-vert', 'bib-n-bleu', 'bib-n-violet'])
    expect([regle('.bib-n-vert'), regle('.bib-n-bleu'), regle('.bib-n-violet')]).toEqual(['background:#0F766E', 'background:#2563EB', 'background:#7C3AED'])
    expect(regle('.bib-pastille b')).toContain('border-radius:999px')
    expect(regle('.bib-pastille b')).toContain('color:#fff')
    expect(document.querySelector('.bib-pastille-auto svg').getAttribute('width')).toBe('14')
    expect(screen.queryByRole('button', { name: '← Retour' })).toBeNull()
  })

  it('CA2 : cartes des modèles communs : grande icône, nom, nombre réel, « Ouvrir → » ; toute la carte ouvre la rubrique', async () => {
    simulerNombres({ documents: 1 })
    const router = afficher('/bibliotheque')
    const documents = await screen.findByRole('link', { name: 'Documents types, 1 modèle' })
    expect(within(cadre('Modèles communs')).getAllByRole('link')).toHaveLength(3)
    expect(documents.querySelector('.bib-ouvrir').textContent).toBe('Voir les documents ')
    expect(documents.querySelector('.bib-ouvrir svg')).toBeTruthy()
    expect(regle('.bib-rubrique-ic')).toContain('width:44px')
    expect(regle('.bib-ic-vert')).toContain('#0F766E')
    expect(regle('.bib-ouvrir')).toContain('color:#0F766E')
    fireEvent.click(documents.querySelector('.bib-ouvrir'))
    expect(router.state.location.pathname).toBe('/bibliotheque/documents-types')
  })

  it('CA3 : formations en carrés plus petits : initiales, nom coupé avec « … », nombre de documents, « Ouvrir → »', async () => {
    simulerNombres({ bibliotheque: FORMATIONS_276 })
    const router = afficher('/bibliotheque')
    const excel = await screen.findByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire, 2 documents' })
    expect(excel.textContent).toBe('EIExcel intermédiaire2 documentsOuvrir ')
    expect(screen.getByRole('link', { name: 'Ouvrir le dossier Gestion de projet agile, 1 document' })).toBeTruthy()
    expect(excel.querySelector('.bib-tuile-initiales').style.color).toBe('rgb(255, 255, 255)')
    // Bibliotheque-nouvelle : tuiles plus petites (≈ 210 × 118 px), 12 px entre les tuiles
    expect(regle('.bib-tuile')).toContain('height:118px')
    expect(regle('.bib-tuile')).toContain('padding:12px 14px')
    expect(regle('.bib-tuiles')).toContain('grid-template-columns:repeat(auto-fill,210px);gap:12px')
    expect(regle('.bib-tuile-nom')).toContain('text-overflow:ellipsis')
    const long = screen.getByRole('link', { name: /^Ouvrir le dossier Management/ })
    expect(long.querySelector('.bib-tuile-nom').getAttribute('title')).toBe(FORMATIONS_276[2].intitule)
    fireEvent.click(excel)
    expect(router.state.location.pathname).toBe('/bibliotheque/formations/1')
  })

  it('CA4 : « Créer un document » est le premier carré du cadre Formations et ouvre la création', async () => {
    simulerNombres({ bibliotheque: FORMATIONS_276 })
    afficher('/bibliotheque')
    await screen.findByRole('link', { name: /^Ouvrir le dossier Excel/ })
    const premier = cadre(/^Formations/).querySelector('.bib-tuiles').firstElementChild
    expect(premier.textContent).toBe('Créer un documentpour une formation')
    expect(regle('.bib-tuile-creer')).toContain('dashed')
    fireEvent.click(premier)
    expect(await screen.findByRole('dialog', { name: /^Créer un document/ })).toBeTruthy()
  })

  it('CA5 : la pastille du titre « Formations » donne le nombre de formations affichées', async () => {
    simulerNombres({ bibliotheque: [...formations(12), ...FORMATIONS_276] })
    afficher('/bibliotheque')
    const recherche = await screen.findByRole('searchbox', { name: 'Rechercher une formation' })
    const pastille = cadre(/^Formations/).querySelector('.bib-compte')
    expect(pastille.getAttribute('aria-label')).toBe('15 formations')
    expect(pastille.textContent).toBe('15')
    fireEvent.change(recherche, { target: { value: 'excel' } })
    expect(pastille.textContent).toBe('1')
    expect(pastille.getAttribute('aria-label')).toBe('1 formation')
    expect(cadre(/^Formations/).contains(recherche)).toBe(true) // la recherche reste dans le cadre
  })

  it('CA6 : au survol, les cartes se soulèvent et la flèche avance ; rien si les animations sont réduites', () => {
    expect(regle('.bib-rubrique:hover,.bib-tuile:hover')).toContain('border-color:var(--brand)')
    expect(regle('.bib-rubrique:hover .bib-ouvrir svg,.bib-tuile:hover .bib-ouvrir svg')).toContain('translateX(3px)')
    expect(CSS).toMatch(/@media \(prefers-reduced-motion:reduce\)\{[^\n]*\.bib-tuile:hover\{transform:none\}/)
    expect(CSS).toMatch(/@media \(prefers-reduced-motion:reduce\)\{[^\n]*\.bib-ouvrir svg\{transform:none\}/)
  })

  it('CA7 : petit écran : cartes empilées, carrés sur plusieurs lignes, rien ne déborde', () => {
    expect(CSS).toContain('@media (max-width:1000px){.bib-rubriques{grid-template-columns:1fr}')
    expect(CSS).toContain('.bib-tuiles{grid-template-columns:repeat(2,minmax(0,1fr))}')
    expect(regle('.bib-tuile')).toContain('min-width:0')
    expect(regle('.bib-tuile-bas')).toContain('min-width:0')
  })

  it('CA8 : chaque carte est atteignable au clavier, contour visible ; le lecteur annonce le nom et le nombre', async () => {
    simulerNombres({ bibliotheque: FORMATIONS_276 })
    afficher('/bibliotheque')
    const excel = await screen.findByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire, 2 documents' })
    for (const carte of [...tuiles(), excel]) {
      expect(carte.getAttribute('tabindex')).toBeNull()
      carte.focus()
      expect(document.activeElement).toBe(carte)
    }
    expect(regle('.bib-rubrique:focus-visible,.bib-tuile:focus-visible')).toContain('outline:3px solid var(--brand)')
    expect(regle('.bib-tuile-creer:focus-visible')).toContain('outline:3px solid var(--brand)')
  })

  it('CA9 : le reste de la Bibliothèque ne change pas (pages intérieures, « Créer un document »)', async () => {
    simulerNombres({ documents: 0, questionnaires: 0, quiz: 0 })
    afficher('/bibliotheque/documents-types')
    expect(await screen.findByRole('button', { name: '← Retour' })).toBeTruthy()
    expect(filAriane().textContent).toBe('Bibliothèque › Documents types')
    expect(document.querySelector('.bib-cadre')).toBeNull()
  })
})

// « Ouvrir → » en bas à droite de chaque carte, sur la même ligne que le nombre (prototype-bibliotheque).
// Accueil-Bibliotheque-nouveau : seulement les carrés des formations (les cartes des modèles communs ont leur propre lien)
describe('« Ouvrir → » à droite du nombre', () => {
  it('carrés des formations : le nombre à gauche, « Ouvrir → » à droite, sur une ligne', async () => {
    simulerNombres({ bibliotheque: [{ ...EXCEL, nombre_documents: 2 }] })
    afficher('/bibliotheque')
    const excel = await screen.findByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire, 2 documents' })
    expect([...excel.querySelector('.bib-ligne').children].map((e) => e.className)).toEqual(['bib-tuile-sous', 'bib-ouvrir'])
    expect(excel.querySelector('.bib-ligne').textContent).toBe('2 documentsOuvrir ')
    expect(regle('.bib-ligne')).toContain('justify-content:space-between')
    expect(regle('.bib-ouvrir')).toContain('margin-left:auto')
  })
})

// Accueil-Bibliotheque-nouveau (prototype-interface-amelioree) : bandeau vert clair avec les vrais nombres, cartes des
// modèles communs chacune dans sa couleur (phrase, exemples, lien du bas) ; cadre « Formations » inchangé.
describe('Nouvel accueil de la Bibliothèque', () => {
  const carte = (nom) => screen.getByRole('link', { name: new RegExp(`^${nom}`) })

  it('pastilles du bandeau : vrais nombres (singulier si 1), formations qui ont au moins un document', async () => {
    simulerNombres({ documents: 1, questionnaires: 1, bibliotheque: [{ ...EXCEL, nombre_documents: 3 }, { ...AGILE, nombre_documents: 0 }] })
    afficher('/bibliotheque')
    await waitFor(() => expect([...document.querySelectorAll('.bib-pastille')].map((e) => e.textContent))
      .toEqual(['1 document type', '1 questionnaire', '1 formation', 'Remplis automatiquement à chaque session']))
  })

  it('pendant le chargement : les pastilles sans les nombres', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    afficher('/bibliotheque')
    expect([...document.querySelectorAll('.bib-pastille')].map((e) => e.textContent))
      .toEqual(['documents types', 'questionnaires', 'formations', 'Remplis automatiquement à chaque session'])
  })

  it('pile de feuilles à droite du bandeau : 3 feuilles et une coche, cachée aux lecteurs d’écran et sous 900 px', async () => {
    simulerNombres()
    afficher('/bibliotheque')
    const pile = (await screen.findByRole('heading', { level: 2, name: 'Vos documents sont prêts' })).closest('header').querySelector('.bib-pile')
    expect(pile.getAttribute('aria-hidden')).toBe('true')
    expect(pile.querySelectorAll('.bib-feuille')).toHaveLength(3)
    expect(pile.querySelector('.bib-feuille-1').children).toHaveLength(4) // 4 petites lignes sur la feuille de devant
    expect(pile.querySelector('.bib-coche').textContent).toBe('✓')
    expect(regle('.bib-feuille')).toContain('width:64px;height:84px;border-radius:9px')
    // Bibliotheque-nouvelle : feuilles en gris clair, feuille de devant blanche avec bordure
    expect(regle('.bib-feuille-3')).toBe('left:66px;background:#E2E8F0;transform:rotate(9deg)')
    expect(regle('.bib-feuille-2')).toBe('left:42px;background:#F1F5F9;border:1px solid #E2E8F0;transform:rotate(4deg)')
    expect(regle('.bib-feuille-1')).toContain('background:#fff;border:1px solid #E2E8F0')
    expect(regle('.bib-coche')).toContain('background:#10B981;border:3px solid #fff')
    expect(CSS).toContain('@media (max-width:900px){.bib-pile{display:none}}')
  })

  it('chaque carte : icône blanche sur sa couleur, nombre, nom, phrase, exemples, lien du bas', async () => {
    simulerNombres()
    afficher('/bibliotheque')
    await screen.findByRole('link', { name: 'Documents types, 9 modèles' })
    expect(tuiles().map((t) => t.className)).toEqual(['bib-rubrique bib-rubrique-vert', 'bib-rubrique bib-rubrique-bleu', 'bib-rubrique bib-rubrique-violet'])
    expect(tuiles().map((t) => t.querySelector('.bib-rubrique-texte').textContent)).toEqual([
      'Les documents officiels de vos formations, déjà conformes Qualiopi.',
      'Pour recueillir l’avis des apprenants, des clients et des financeurs.',
      'Pour évaluer les acquis en début et en fin de formation.',
    ])
    expect(tuiles().map((t) => [...t.querySelectorAll('.bib-exemples span')].map((e) => e.textContent))).toEqual([
      ['Convention', 'Contrat', 'Convocation', 'Attestation'], ['Analyse du besoin', 'Satisfaction à chaud', 'À froid'],
      ['Positionnement', 'Évaluation finale'],
    ])
    expect(tuiles().map((t) => t.querySelector('.bib-ouvrir').textContent))
      .toEqual(['Voir les documents ', 'Voir les questionnaires ', 'Créer un premier quiz '])
    // Bibliotheque-nouvelle : couleur de la carte (lien du bas), plus de bandeau de couleur en haut
    expect(regle('.bib-rubrique-vert')).toContain('--c:#0F766E')
    expect(regle('.bib-rubrique-bleu')).toContain('--c:#2563EB')
    expect(regle('.bib-rubrique-violet')).toContain('--c:#7C3AED')
    expect(regle('.bib-rubrique-haut')).not.toContain('background')
    expect(regle('.bib-rubrique-ic')).toContain('color:#fff')
    expect(regle('.bib-rubrique b')).toContain('font-size:calc(15.5 * var(--px-texte))')
    expect(regle('.bib-rubrique .bib-ouvrir')).toContain('color:var(--c)')
  })

  it('Quiz : « Voir les quiz → » dès qu’il y a un quiz', async () => {
    simulerNombres({ quiz: 2 })
    afficher('/bibliotheque')
    await screen.findByRole('link', { name: 'Quiz, 2 quiz' })
    expect(carte('Quiz').querySelector('.bib-ouvrir').textContent).toBe('Voir les quiz ')
  })

  it('au survol : la carte monte de 2 px, ombre douce, bordure de sa couleur ; focus visible', () => {
    expect(regle('.bib-rubrique:hover,.bib-tuile:hover')).toContain('transform:translateY(-2px)')
    expect(regle('.bib-rubrique:hover')).toBe('border-color:var(--c)')
    expect(regle('.bib-rubrique:focus-visible,.bib-tuile:focus-visible')).toContain('outline:3px solid')
  })
})

// Le carré des initiales prend le dégradé du thème de la formation (themes.js), comme sa carte sur la page Formations
// Bibliotheque-prototype-ouvrir : le bas des tuiles des formations ne passe plus à la ligne et ne sort plus de la tuile
describe('Bas des tuiles des formations : une seule ligne', () => {
  it('chaque tuile affiche son nombre de documents et « Ouvrir → », qui mène à la bonne formation', async () => {
    simulerNombres({ bibliotheque: FORMATIONS_276 })
    const router = afficher('/bibliotheque')
    await screen.findByRole('link', { name: /^Ouvrir le dossier Excel/ })
    const attendus = [['Excel intermédiaire', '2 documents', '/bibliotheque/formations/1'], ['Gestion de projet agile', '1 document', '/bibliotheque/formations/2'],
      [FORMATIONS_276[2].intitule, '4 documents', '/bibliotheque/formations/3']]
    for (const [nom, documents, adresse] of attendus) {
      const tuile = screen.getByRole('link', { name: `Ouvrir le dossier ${nom}, ${documents}` })
      expect([...tuile.querySelector('.bib-ligne').children].map((e) => e.textContent)).toEqual([documents, 'Ouvrir '])
      expect(tuile.querySelector('.bib-ouvrir svg')).toBeTruthy()
      expect(tuile.querySelector('.bib-tuile-nom').getAttribute('title')).toBe(nom)
      expect(tuile.getAttribute('href')).toBe(adresse) // toute la tuile, « Ouvrir → » compris, mène à la formation
    }
    fireEvent.click(screen.getByRole('link', { name: /^Ouvrir le dossier Excel/ }).querySelector('.bib-ouvrir'))
    expect(router.state.location.pathname).toBe('/bibliotheque/formations/1')
  })

  it('styles : une ligne collée en bas, sans retour à la ligne ; lien souligné au survol ; vert clair en mode sombre', () => {
    expect(regle('.bib-tuile .bib-ligne')).toBe('margin-top:auto;flex-wrap:nowrap;white-space:nowrap')
    expect(regle('.bib-tuile-formation .bib-tuile-bas')).toBe('margin-top:auto')
    expect(regle('.bib-ligne')).toContain('display:flex')
    expect(regle('.bib-ligne')).toContain('justify-content:space-between')
    expect(regle('.bib-ligne')).toContain('align-items:center')
    expect(regle('.modeles')).toContain('--bib-gris:#64748B')
    expect(regle('.bib-tuile .bib-ouvrir')).not.toContain('background')
    expect(regle('.bib-tuile .bib-ouvrir')).not.toContain('border')
    expect(regle('.bib-ouvrir')).toContain('font-weight:700')
    expect(regle('.bib-tuile:hover .bib-ouvrir')).toContain('text-decoration:underline')
    expect(regle('.bib-tuile-nom')).toContain('white-space:nowrap;overflow:hidden;text-overflow:ellipsis')
    expect(CSS).toContain(':root[data-theme="dark"] .bib-tuile .bib-ouvrir{color:#5EEAD4}')
    expect(CSS).toContain(':root:not([data-theme="light"]) .bib-tuile .bib-ouvrir{color:#5EEAD4}')
  })
})

describe('Tuiles des formations : couleur du thème de la formation', () => {
  // Le navigateur relit les couleurs en rgb(…) : « #EA580C » devient « rgb(234, 88, 12) »
  const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`
  const degrade = (theme) => `linear-gradient(135deg, ${rgb(ART_COL[theme][0])}, ${rgb(ART_COL[theme][1])})`

  it('« Testeur automaticien » : thème test (orange → jaune) ; « Business Analyst » : thème ba (vert → turquoise)', async () => {
    simulerNombres({ bibliotheque: [{ id: 7, intitule: 'Testeur automaticien', nombre_documents: 1 },
      { id: 8, intitule: 'Business Analyst', nombre_documents: 2 }] })
    afficher('/bibliotheque')
    const testeur = (await screen.findByRole('link', { name: /^Ouvrir le dossier Testeur automaticien/ })).querySelector('.bib-tuile-initiales')
    const ba = screen.getByRole('link', { name: /^Ouvrir le dossier Business Analyst/ }).querySelector('.bib-tuile-initiales')
    expect([themeDe('Testeur automaticien'), themeDe('Business Analyst')]).toEqual(['test', 'ba'])
    expect(testeur.style.backgroundImage).toBe(degrade('test'))
    expect(ba.style.backgroundImage).toBe(degrade('ba'))
    expect([testeur.style.color, ba.style.color]).toEqual(['rgb(255, 255, 255)', 'rgb(255, 255, 255)'])
    // le reste de la tuile ne change pas : initiales, nom
    expect([testeur.textContent, ba.textContent]).toEqual(['TA', 'BA'])
  })

  it('formation sans métier reconnu : couleur par défaut du thème « def » ; les modèles communs ne changent pas', async () => {
    simulerNombres({ bibliotheque: [{ ...EXCEL, intitule: 'Cuisine du monde', nombre_documents: 1 }] })
    afficher('/bibliotheque')
    const tuile = await screen.findByRole('link', { name: /^Ouvrir le dossier Cuisine du monde/ })
    expect(tuile.querySelector('.bib-tuile-initiales').style.backgroundImage).toBe(degrade('def'))
    expect(tuiles().map((t) => t.querySelector('.bib-rubrique-ic').className))
      .toEqual(['bib-rubrique-ic bib-ic-vert', 'bib-rubrique-ic bib-ic-bleu', 'bib-rubrique-ic bib-ic-violet'])
  })
})

// Bibliotheque-v3 (Bibliotheque-v3-avant-apres.png) : cartes des modèles communs et tuiles des formations plus vivantes,
// mêmes textes, mêmes liens
describe('Accueil de la Bibliothèque v3 : cartes et tuiles', () => {
  it('les 3 cartes gardent leur titre, leur compteur (chiffre en gras) et leur lien (même destination)', async () => {
    simulerNombres()
    const router = afficher('/bibliotheque')
    await screen.findByRole('link', { name: 'Documents types, 9 modèles' })
    expect(tuiles().map((t) => [t.querySelector('b').textContent, t.querySelector('.bib-rubrique-nombre').textContent,
      t.querySelector('.bib-ouvrir').textContent, t.getAttribute('href')])).toEqual([
      ['Documents types', '9 modèles', 'Voir les documents ', '/bibliotheque/documents-types'],
      ['Questionnaires', '8 questionnaires', 'Voir les questionnaires ', '/bibliotheque/questionnaires'],
      ['Quiz', '0 quiz', 'Créer un premier quiz ', '/bibliotheque/quiz'],
    ])
    expect(tuiles().map((t) => t.querySelector('.bib-rubrique-nombre strong').textContent)).toEqual(['9', '8', '0'])
    // Bibliotheque-nouvelle : plus de grande icône en filigrane ; icône et nombre décoratifs (aria-hidden)
    tuiles().forEach((t) => {
      expect(t.querySelector('.bib-rubrique-filigrane')).toBeNull()
      expect(t.querySelector('.bib-rubrique-ic').closest('[aria-hidden="true"]')).toBeTruthy()
    })
    fireEvent.click(tuiles()[1].querySelector('.bib-ouvrir'))
    expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires')
  })

  it('styles des cartes (Bibliotheque-nouvelle) : carte blanche, icône en dégradé avec halo, grand nombre, lien sous une ligne pointillée', () => {
    expect(regle('.bib-rubrique')).toContain('background:var(--bib-carte);border:1px solid var(--bib-bord);border-radius:18px')
    expect(regle('.bib-rubrique')).toContain('box-shadow:var(--bib-ombre)')
    expect(regle('.modeles')).toContain('--bib-carte:#fff')
    expect(regle('.bib-rubrique-ic')).toContain('width:44px;height:44px;border-radius:12px')
    expect(regle('.bib-rubrique-ic')).toContain('box-shadow:0 8px 18px var(--c-ombre)')
    expect(regle('.bib-ic-vert')).toBe('background:linear-gradient(135deg,#0F766E,#14B8A6)')
    expect(regle('.bib-ic-bleu')).toBe('background:linear-gradient(135deg,#2563EB,#60A5FA)')
    expect(regle('.bib-ic-violet')).toBe('background:linear-gradient(135deg,#7C3AED,#C084FC)')
    expect(regle('.bib-rubrique-nombre strong')).toContain('font-size:calc(26 * var(--px-texte));font-weight:700')
    expect(regle('.bib-rubrique-texte')).toContain('font-size:calc(13 * var(--px-texte))')
    expect(regle('.modeles')).toContain('--bib-texte:#475569')
    expect(regle('.bib-exemples span')).toContain('background:var(--bib-fond);border:1px solid var(--bib-bord2)')
    expect(regle('.modeles')).toContain('--bib-bord2:#E7ECF1')
    expect(regle('.bib-rubrique .bib-ouvrir')).toContain('border-top:1px dashed var(--bib-bord);color:var(--c)')
    // titres de section : petit carré vert de 28 px aux coins de 8 px devant le titre, titre 16 px gras
    expect(regle('.bib-titre-ic')).toContain('width:28px;height:28px;border-radius:8px')
    expect(regle('.bib-titre-ic')).toContain('background:#F0FDFA;border:1px solid #CCFBF1;color:#0F766E')
    expect(regle('.bib-section-titre h2')).toContain('font-size:calc(16 * var(--px-texte));font-weight:700')
    expect(regle('.bib-cadre-tete h2')).toContain('font-size:calc(16 * var(--px-texte));font-weight:700')
    expect(regle('.modeles')).toContain('--bib-gris:#64748B')
    // mode sombre : fonds sombres et textes clairs (mêmes couleurs d'icônes)
    expect(CSS).toContain(':root[data-theme="dark"] .modeles{--bib-fond:var(--surface-2)')
    expect(CSS).toMatch(/@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme="light"\]\) \.modeles\{--bib-fond:var\(--surface-2\)/)
  })

  it('titres de section : un petit carré vert devant « Modèles communs » et « Formations », caché aux lecteurs d’écran', async () => {
    simulerNombres()
    afficher('/bibliotheque')
    await screen.findByRole('link', { name: /^Ouvrir le dossier Excel/ })
    for (const titre of [screen.getByRole('heading', { level: 2, name: 'Modèles communs' }), screen.getByRole('heading', { level: 2, name: /^Formations/ })]) {
      const carre = titre.firstElementChild
      expect(carre.className).toBe('bib-titre-ic')
      expect(carre.getAttribute('aria-hidden')).toBe('true')
      expect(carre.querySelector('svg')).toBeTruthy()
    }
  })

  it('tuiles des formations : couleur de thème gardée, nombre de documents en pastille grise, « Ouvrir » en petit bouton', async () => {
    simulerNombres({ bibliotheque: [{ id: 7, intitule: 'Testeur automaticien', nombre_documents: 1 },
      { id: 8, intitule: 'Business Analyst', nombre_documents: 3 }] })
    afficher('/bibliotheque')
    const testeur = await screen.findByRole('link', { name: 'Ouvrir le dossier Testeur automaticien, 1 document' })
    const ba = screen.getByRole('link', { name: 'Ouvrir le dossier Business Analyst, 3 documents' })
    expect([testeur.style.getPropertyValue('--t1'), testeur.style.getPropertyValue('--t2')]).toEqual([ART_COL.test[0], ART_COL.test[1]])
    expect([ba.style.getPropertyValue('--t1'), ba.style.getPropertyValue('--t2')]).toEqual([ART_COL.ba[0], ART_COL.ba[1]])
    expect(testeur.querySelector('.bib-tuile-initiales').style.backgroundImage).toContain('linear-gradient(135deg')
    expect([testeur, ba].map((t) => t.querySelector('.bib-tuile-sous').textContent)).toEqual(['1 document', '3 documents'])
    expect(testeur.className).toBe('bib-tuile bib-tuile-formation')
    expect(document.querySelector('.bib-tuile-creer').className).toBe('bib-tuile bib-tuile-creer')
    // Bibliotheque-nouvelle : plus de liseré ni de halo ; carré de 42 px avec un petit halo de la couleur de la formation
    expect(regle('.bib-tuile-formation::before')).toBe('')
    expect(regle('.bib-tuile-formation::after')).toBe('')
    expect(regle('.bib-tuile')).toContain('background:var(--bib-carte);border:1px solid var(--bib-bord2)')
    expect(regle('.bib-tuile')).toContain('border-radius:14px')
    expect(regle('.bib-tuile-formation .bib-tuile-initiales')).toBe('box-shadow:0 4px 10px color-mix(in srgb,var(--t1) 30%,transparent)')
    expect(regle('.bib-tuile-initiales')).toContain('width:34px;height:34px;border-radius:10px')
    expect(regle('.bib-tuile-nom')).toContain('font-size:calc(14.5 * var(--px-texte))')
    // Bibliotheque-prototype-ouvrir : nombre de documents en texte gris, « Ouvrir → » en lien texte vert
    expect(regle('.bib-tuile-formation .bib-tuile-sous')).toBe('min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--bib-gris);font-size:calc(13 * var(--px-texte))')
    expect(regle('.bib-tuile .bib-ouvrir')).toBe('gap:4px;color:#0F766E;font-size:calc(13.5 * var(--px-texte))')
    // « Créer un document » : bordure pointillée, « + » blanc dans un carré vert en dégradé
    expect(regle('.bib-tuile-creer')).toContain('border:1.5px dashed #C7D2DE')
    expect(regle('.bib-tuile-plus')).toContain('background:linear-gradient(135deg,#0F766E,#14B8A6);color:#fff')
  })
})

// Bibliotheque-taille-texte : taille intermédiaire (N px à l'écran) et accueil sur un seul écran de portable
describe('Accueil : taille du texte intermédiaire et page sur un écran', () => {
  const taille = (n) => `font-size:calc(${n} * var(--px-texte))`
  it('tailles à l’écran : 11 / 13 / 13,5 / 15,5 / 16 / 20 / 26 / 12', () => {
    expect(regle('.bib-entete-surtitre')).toContain(taille(11))
    for (const sel of ['.bib-pastille', '.bib-rubrique-texte', '.bib-exemples span', '.bib-section-titre small', '.bib-cadre-tete p', '.bib-compte', '.bib-tuile-sous']) {
      expect(regle(sel)).toContain(taille(13))
    }
    expect(regle('.bib-ouvrir')).toContain(taille(13.5))
    expect(regle('.bib-rubrique .bib-ouvrir')).toContain(taille(13.5))
    expect(regle('.bib-tuile .bib-ouvrir')).toContain(taille(13.5))
    expect(regle('.bib-rubrique b')).toContain(taille(15.5))
    expect(regle('.bib-section-titre h2')).toContain(taille(16))
    expect(regle('.bib-cadre-tete h2')).toContain(taille(16))
    expect(regle('.bib-entete h2')).toContain(taille(20))
    expect(regle('.bib-rubrique-nombre strong')).toContain(taille(26))
    expect(regle('.bib-rubrique-nombre')).toContain(taille(12))
  })

  it('mise en page resserrée : bandeau 20px 24px sur une ligne de pastilles, cartes 18px, icône 44 px, 2 lignes, 20 px entre les blocs', () => {
    expect(regle('.bib-entete')).toContain('padding:20px 24px')
    expect(regle('.bib-entete>div:first-child')).toBe('min-width:0')
    expect(regle('.bib-rubrique')).toContain('gap:12px;padding:18px')
    expect(regle('.bib-rubrique-ic')).toContain('width:44px;height:44px')
    expect(regle('.bib-rubrique-texte')).toContain('-webkit-line-clamp:2;line-clamp:2;overflow:hidden')
    expect(regle('.bib-communs')).toBe('margin-top:20px')
    expect(regle('.bib-cadre')).toContain('margin-top:20px')
  })
})
