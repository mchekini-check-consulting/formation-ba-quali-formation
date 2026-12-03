import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { FenetreChoixModeles } from '../sessions/FenetreChoixModeles'
import { elementsBibliotheque } from '../sessions/regleEnvoi'
import { destinationCreation, messageNom, modelesLibres, refusCreation } from './reglesCreerDocument'

// Bibliothèque « Créer un document » pour une formation (RG-M30 à RG-M35, critères 1 à 13) : accueil, fenêtre
// « Créer un document », dossier de la formation, éditeur d'un document créé et choix des documents dans la session.
// GET /bibliotheque/, /formations/, /formations/<id>/modeles/, /formations/<id>/formulaires/, /modeles/,
// /formulaires/?type=..., POST /formations/<id>/documents/ simulés
const EXCEL = { id: 7, intitule: 'Excel intermédiaire', statut: 'VALIDEE' }
const AGILE = { id: 8, intitule: 'Gestion de projet agile', statut: 'BROUILLON' }
const ANCIENNE = { id: 9, intitule: 'Ancienne formation', statut: 'ARCHIVEE' }
const SIGNATURE = { signataires: ['organisme'], ordre: 'libre', verification: 'email', expiration_jours: 14, relance_jours: 3 }
const CONVOCATION = { id: 1, type: 'CONVOCATION', origine: 'COPIE', nom: 'Convocation', statut: 'FORMATION', formation: EXCEL,
  contenu: '<h1>CONVOCATION</h1>', variables: [], signature: null, identique_generique: false }
const REGLEMENT = { id: 5, type: null, origine: 'CREE', nom: 'Règlement intérieur', statut: 'FORMATION', formation: EXCEL,
  contenu: '<h1>Règlement intérieur</h1>', variables: [], signature: SIGNATURE, identique_generique: null }
const TYPES = [{ type: 'PROGRAMME', nom: 'Programme de la formation' }, { type: 'CONVOCATION', nom: 'Convocation' }]
  .map((m) => ({ ...m, statut: 'ORIGINE', contenu: '<p></p>', variables: [] }))
const QUESTIONNAIRES = [{ id: 'origine-SATISFACTION', type: 'QUESTIONNAIRE', nom: 'Satisfaction à chaud', code_origine: 'SATISFACTION', statut: 'ORIGINE' }]
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ dossier = [CONVOCATION, REGLEMENT], copies = [], questionnaires = QUESTIONNAIRES, cree = REGLEMENT } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/yousign/')) return ok({ connecte: true, environnement: 'Sandbox' })
    if (url.endsWith('/variables/')) return ok([])
    if (url.endsWith('/bibliotheque/')) return ok({ formations: [EXCEL] })
    if (url.endsWith('/formations/')) return ok([AGILE, ANCIENNE, EXCEL])
    if (url.endsWith('/formations/7/documents/') && options.method === 'POST') return ok(cree, 201)
    if (url.endsWith('/formations/7/documents/5/')) return ok(REGLEMENT)
    if (/\/formations\/\d+\/formulaires\/$/.test(url)) return ok({ formation: EXCEL, formulaires: copies })
    if (url.endsWith('/formations/7/modeles/')) return ok({ formation: EXCEL, modeles: dossier })
    if (url.endsWith('/formations/8/modeles/')) return ok({ formation: AGILE, modeles: [] })
    if (url.endsWith('/modeles/')) return ok({ modeles: TYPES })
    if (url.includes('/formulaires/?type=QUESTIONNAIRE')) return ok({ formulaires: questionnaires })
    if (url.includes('/formulaires/?type=QUIZ')) return ok({ formulaires: [] })
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
beforeAll(() => {
  const vide = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] })
  Range.prototype.getClientRects ??= vide
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})

function afficher(adresse) {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return router
}
const fenetre = () => screen.getByRole('dialog', { name: /^Créer un document/ })
const posts = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST')

async function ouvrirDepuisAccueil() {
  const router = afficher('/bibliotheque')
  fireEvent.click(await screen.findByRole('button', { name: /Créer un document/ }))
  await within(fenetre()).findByRole('option', { name: 'Excel intermédiaire' })
  return router
}
async function ouvrirDepuisDossier(id = 7) {
  const router = afficher(`/bibliotheque/formations/${id}`)
  fireEvent.click(await screen.findByRole('button', { name: /Créer un document/ }))
  return router
}
const depart = (nom) => within(fenetre()).getByRole('radio', { name: new RegExp(nom) })

describe('Accueil de la Bibliothèque (critères 1 et 2)', () => {
  it('CA1 : « ← Retour » à la place du titre (gardé pour les lecteurs d’écran) ; « Formations » n’est plus affiché', async () => {
    simulerBackend()
    const router = createMemoryRouter(routes, { initialEntries: ['/tableau-de-bord', '/bibliotheque'], initialIndex: 1 })
    render(<RouterProvider router={router} />)
    expect((await screen.findByRole('heading', { level: 1, name: 'Bibliothèque' })).className).toBe('sr-only')
    expect(screen.getByRole('heading', { level: 2, name: 'Formations' }).className).toBe('sr-only')
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/tableau-de-bord'))
  })

  it('CA1 : ouverte directement, « ← Retour » ramène à l’accueil', async () => {
    simulerBackend()
    const router = afficher('/bibliotheque')
    fireEvent.click(await screen.findByRole('button', { name: '← Retour' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })

  it('CA2 : la première carte de la grille est « Créer un document — pour une formation », en pointillés', async () => {
    simulerBackend()
    afficher('/bibliotheque')
    await screen.findByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire' })
    const premiere = document.querySelector('.bib-tuiles').firstElementChild
    expect(premiere.className).toContain('bib-tuile-creer')
    expect(premiere.textContent).toBe('Créer un documentpour une formation')
  })
})

describe('Fenêtre « Créer un document » (critères 3, 5, 6, 12)', () => {
  it('CA3 : Formation (non archivées, triées), Quel document ?, Point de départ, Nom, case signature', async () => {
    simulerBackend()
    await ouvrirDepuisAccueil()
    const f = fenetre()
    expect(within(f).getAllByRole('option').map((o) => o.textContent)).toEqual(['Excel intermédiaire', 'Gestion de projet agile'])
    expect(within(f).getAllByRole('radio', { name: /Document|Questionnaire|Quiz/ }).filter((r) => r.tagName === 'BUTTON')
      .map((r) => [r.textContent, r.getAttribute('aria-checked')]))
      .toEqual([['DocumentContrat, règlement, convocation…', 'true'], ['QuestionnaireBesoin, satisfaction, avis…', 'false'],
        ['QuizÉvaluer les acquis', 'false']])
    expect(depart('À partir de zéro').checked).toBe(true)
    expect(within(f).getByLabelText('Nom du document')).toBeTruthy()
    expect(within(f).getByRole('checkbox', { name: /Ce document doit être signé/ }).checked).toBe(false)
    // Questionnaire : pas de case signature
    fireEvent.click(within(f).getByRole('radio', { name: /^Questionnaire/ }))
    expect(within(f).getByLabelText('Nom du questionnaire')).toBeTruthy()
    expect(within(f).queryByRole('checkbox', { name: /signé/ })).toBeNull()
  })

  it('CA5 : « À partir de zéro » sans nom : message sous le champ, rien n’est créé ni ouvert', async () => {
    const fetchMock = simulerBackend()
    const router = await ouvrirDepuisAccueil()
    fireEvent.click(within(fenetre()).getByRole('button', { name: 'Créer' }))
    expect(within(fenetre()).getByRole('alert').textContent).toBe('Donnez un nom au document.')
    fireEvent.click(within(fenetre()).getByRole('radio', { name: /^Quiz/ }))
    fireEvent.change(within(fenetre()).getByLabelText('Nom du quiz'), { target: { value: '   ' } })
    fireEvent.click(within(fenetre()).getByRole('button', { name: 'Créer' }))
    expect(within(fenetre()).getByRole('alert').textContent).toBe('Donnez un nom au quiz.')
    expect(router.state.location.pathname).toBe('/bibliotheque')
    expect(posts(fetchMock)).toHaveLength(0)
    expect(messageNom('QUESTIONNAIRE')).toBe('Donnez un nom au questionnaire.')
  })

  it('CA6 : « À partir de la Bibliothèque » ne propose que les modèles sans version pour la formation', async () => {
    simulerBackend()
    await ouvrirDepuisAccueil()
    await waitFor(() => expect(depart('À partir de la Bibliothèque').disabled).toBe(false))
    fireEvent.click(depart('À partir de la Bibliothèque'))
    // La convocation a déjà sa version pour Excel : seul le programme est proposé
    expect(within(within(fenetre()).getByLabelText('Modèle')).getAllByRole('option').map((o) => o.textContent))
      .toEqual(['Programme de la formation'])
    expect(within(fenetre()).queryByLabelText('Nom du document')).toBeNull()
  })

  it('CA6 : l’option est désactivée quand tous les modèles existent déjà pour la formation', async () => {
    simulerBackend({ copies: [{ id: 3, bibliotheque_id: 'origine-SATISFACTION', type: 'QUESTIONNAIRE' }] })
    await ouvrirDepuisAccueil()
    fireEvent.click(within(fenetre()).getByRole('radio', { name: /^Questionnaire/ }))
    expect(await within(fenetre()).findByText('Tous les modèles existent déjà pour cette formation.')).toBeTruthy()
    expect(depart('À partir de la Bibliothèque').disabled).toBe(true)
  })

  it('modèles libres : documents types et questionnaires sans version pour la formation', async () => {
    simulerBackend({ copies: [{ id: 3, bibliotheque_id: 'origine-SATISFACTION' }] })
    expect(await modelesLibres(7, 'DOCUMENT')).toEqual([{ valeur: 'PROGRAMME', nom: 'Programme de la formation' }])
    expect(await modelesLibres(7, 'QUESTIONNAIRE')).toEqual([])
    expect(await modelesLibres(8, 'QUIZ')).toEqual([])
  })

  it('CA12 : role dialog relié à son titre, focus sur Nom, 3 cartes radio au clavier, Échap ferme', async () => {
    simulerBackend()
    await ouvrirDepuisAccueil()
    const f = fenetre()
    expect(document.getElementById(f.getAttribute('aria-labelledby')).textContent).toBe('Créer un document')
    expect(document.activeElement).toBe(within(f).getByLabelText('Nom du document'))
    const document1 = within(f).getByRole('radio', { name: /^Document/ })
    fireEvent.keyDown(document1, { key: 'ArrowRight' })
    expect(within(f).getByRole('radio', { name: /^Questionnaire/ }).getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(within(f).getByRole('radio', { name: /^Questionnaire/ }))
    fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' })
    fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' })
    expect(within(f).getByRole('radio', { name: /^Quiz/ }).getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(document.activeElement, { key: 'Enter' }) // autre touche : rien ne change
    expect(within(f).getByRole('radio', { name: /^Quiz/ }).getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('Dossier d’une formation (critères 4, 8, 9, 10)', () => {
  it('CA4 : un seul bouton « Créer un document » ; la fenêtre n’a pas le champ Formation et porte le nom de la formation', async () => {
    simulerBackend()
    await ouvrirDepuisDossier()
    expect(screen.getAllByRole('button', { name: /Créer un document/ })).toHaveLength(1)
    expect(within(fenetre()).getByRole('heading', { level: 2 }).textContent).toBe('Créer un document · Excel intermédiaire')
    expect(within(fenetre()).queryByLabelText('Formation')).toBeNull()
  })

  it('CA8, CA9 : document créé : étiquette « À signer », pas de « Rétablir » ; la copie garde « Rétablir le document type »', async () => {
    simulerBackend()
    afficher('/bibliotheque/formations/7')
    const reglement = await screen.findByRole('article', { name: 'Règlement intérieur' })
    expect(within(reglement).getByText('À signer')).toBeTruthy()
    expect(within(reglement).queryByRole('button', { name: /Rétablir/ })).toBeNull()
    expect(within(reglement).getByRole('link', { name: 'Ouvrir Règlement intérieur' }).getAttribute('href'))
      .toBe('/bibliotheque/formations/7/documents/5')
    const convocation = screen.getByRole('article', { name: 'Convocation' })
    expect(within(convocation).queryByText('À signer')).toBeNull()
    expect(within(convocation).getByRole('button', { name: 'Rétablir le document type' })).toBeTruthy()
  })

  it('CA10 : formation sans élément propre : message vide et bouton « Créer un document »', async () => {
    simulerBackend()
    afficher('/bibliotheque/formations/8')
    expect(await screen.findByText('Aucun document propre à cette formation')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Créer un document/ })).toBeTruthy()
  })
})

describe('Après « Créer » (critères 7, 8, 9)', () => {
  it('CA7, CA8 : document à partir de zéro, à signer : l’éditeur s’ouvre avec la carte signature ; « Enregistrer » le crée', async () => {
    const fetchMock = simulerBackend()
    const router = await ouvrirDepuisDossier()
    fireEvent.change(within(fenetre()).getByLabelText('Nom du document'), { target: { value: 'Règlement intérieur' } })
    fireEvent.click(within(fenetre()).getByRole('checkbox', { name: /Ce document doit être signé/ }))
    fireEvent.click(within(fenetre()).getByRole('button', { name: 'Créer' }))
    expect(await screen.findByRole('textbox', { name: 'Règlement intérieur' })).toBeTruthy()
    expect(router.state.location.pathname).toBe('/bibliotheque/formations/7/documents/nouveau')
    expect(screen.getByRole('navigation', { name: 'Fil d\'Ariane' }).textContent).toBe('Bibliothèque › Excel intermédiaire › Règlement intérieur')
    expect(screen.getByRole('region', { name: 'Signature électronique' })).toBeTruthy()
    // CA9 : ni « Voir le document type » ni « Voir le modèle d’origine »
    expect(screen.queryByRole('button', { name: /Voir le/ })).toBeNull()
    expect(posts(fetchMock)).toHaveLength(0) // RG-M33 : rien n'est créé avant « Enregistrer »
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/7'))
    const [[url, options]] = posts(fetchMock)
    const corps = JSON.parse(options.body)
    expect(url).toContain('/formations/7/documents/')
    expect([corps.type, corps.depart, corps.nom, corps.signature.signataires]).toEqual(['DOCUMENT', 'ZERO', 'Règlement intérieur', ['organisme']])
    expect(corps.contenu).toContain('sigz')
  })

  it('CA7 : « Retour » sans enregistrer ne crée rien ; sans la case, pas de carte signature', async () => {
    const fetchMock = simulerBackend()
    const router = await ouvrirDepuisDossier()
    fireEvent.change(within(fenetre()).getByLabelText('Nom du document'), { target: { value: 'Charte <qualité>' } })
    fireEvent.click(within(fenetre()).getByRole('button', { name: 'Créer' }))
    expect(await screen.findByRole('textbox', { name: 'Charte <qualité>' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Signature électronique' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/7'))
    expect(posts(fetchMock)).toHaveLength(0)
  })

  it('page rechargée sans les choix de la fenêtre : retour au dossier, rien n’est créé', async () => {
    simulerBackend()
    const router = afficher('/bibliotheque/formations/7/documents/nouveau')
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/7'))
    const routerQuiz = afficher('/bibliotheque/formations/7/quiz/nouveau')
    await waitFor(() => expect(routerQuiz.state.location.pathname).toBe('/bibliotheque/formations/7'))
  })

  it('CA7 : questionnaire à partir de zéro : sa page s’ouvre pour la formation, « Enregistrer » le crée', async () => {
    const fetchMock = simulerBackend({ cree: { id: 12, type: 'QUESTIONNAIRE', nom: 'Avis à chaud' } })
    const router = await ouvrirDepuisDossier()
    fireEvent.click(within(fenetre()).getByRole('radio', { name: /^Questionnaire/ }))
    fireEvent.change(within(fenetre()).getByLabelText('Nom du questionnaire'), { target: { value: 'Avis à chaud' } })
    fireEvent.click(within(fenetre()).getByRole('button', { name: 'Créer' }))
    expect(await screen.findByRole('heading', { level: 1, name: /Avis à chaud/ })).toBeTruthy()
    expect(router.state.location.pathname).toBe('/bibliotheque/formations/7/questionnaires/nouveau')
    expect(screen.queryByRole('button', { name: /de la Bibliothèque/ })).toBeNull()
    fireEvent.change(screen.getByRole('textbox', { name: 'Question 1' }), { target: { value: 'Votre avis ?' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Réponse 1 de la question 1' }), { target: { value: 'Oui' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Réponse 2 de la question 1' }), { target: { value: 'Non' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/7'))
    const corps = JSON.parse(posts(fetchMock)[0][1].body)
    expect([corps.type, corps.depart, corps.nom]).toEqual(['QUESTIONNAIRE', 'ZERO', 'Avis à chaud'])
  })

  it('CA7 : « À partir de la Bibliothèque » ouvre l’éditeur du nouveau modèle de la formation (= « Dupliquer »)', async () => {
    simulerBackend()
    const router = await ouvrirDepuisAccueil()
    await waitFor(() => expect(depart('À partir de la Bibliothèque').disabled).toBe(false))
    fireEvent.click(depart('À partir de la Bibliothèque'))
    fireEvent.click(within(fenetre()).getByRole('button', { name: 'Créer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/7/programme/nouveau'))
  })

  it('CA7 : questionnaire de la Bibliothèque : page de la nouvelle copie', async () => {
    simulerBackend()
    const router = await ouvrirDepuisAccueil()
    fireEvent.click(within(fenetre()).getByRole('radio', { name: /^Questionnaire/ }))
    await waitFor(() => expect(depart('À partir de la Bibliothèque').disabled).toBe(false))
    fireEvent.click(depart('À partir de la Bibliothèque'))
    fireEvent.click(within(fenetre()).getByRole('button', { name: 'Créer' }))
    await waitFor(() => expect(router.state.location.pathname)
      .toBe('/bibliotheque/formations/7/formulaires/origine-SATISFACTION/nouveau'))
  })

  it('CA8, CA9 : document créé enregistré : carte signature, pas de « Voir le document type » ; Enregistrer garde la signature', async () => {
    const fetchMock = simulerBackend()
    afficher('/bibliotheque/formations/7/documents/5')
    expect(await screen.findByRole('textbox', { name: 'Règlement intérieur' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Signature électronique' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Voir le/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'PUT')).toBe(true))
    const [url, options] = fetchMock.mock.calls.find(([, o]) => o?.method === 'PUT')
    expect(url).toContain('/formations/7/documents/5/')
    expect(JSON.parse(options.body).signature).toEqual(SIGNATURE)
  })
})

describe('Session, onglet Documents (critère 13)', () => {
  const formation = [CONVOCATION, REGLEMENT, { ...REGLEMENT, id: 6, nom: 'Charte', signature: null }]

  it('CA13 : les documents créés pour la formation s’ajoutent aux documents types ; « À signer » seulement s’ils ont une signature', () => {
    const elements = elementsBibliotheque([{ ...TYPES[1], signature: SIGNATURE }, TYPES[0]], [], formation)
    expect(elements.map((e) => [e.reference, e.nom, e.aSigner])).toEqual([
      ['CONVOCATION', 'Convocation', true], ['PROGRAMME', 'Programme de la formation', false],
      ['formation-5', 'Règlement intérieur', true], ['formation-6', 'Charte', false]])
  })

  it('CA13 : « Choisir dans mes modèles » affiche l’étiquette « À signer », sans envoi en signature', () => {
    render(<FenetreChoixModeles bibliotheque={elementsBibliotheque([TYPES[0]], [], formation)} choisis={[]}
      onAjouter={() => {}} onFermer={() => {}} />)
    const reglement = screen.getByRole('checkbox', { name: /Règlement intérieur/ }).closest('li')
    expect(within(reglement).getByText('À signer')).toBeTruthy()
    expect(within(reglement).getByText('Créé pour la formation')).toBeTruthy()
    expect(within(screen.getByRole('checkbox', { name: /Charte/ }).closest('li')).queryByText('À signer')).toBeNull()
    expect(screen.queryByRole('button', { name: /signature/i })).toBeNull()
  })
})

describe('Règles de la fenêtre « Créer un document »', () => {
  it('refus : nom ou modèle manquant ; sinon rien', () => {
    expect(refusCreation({ depart: 'ZERO', nom: ' ', modele: '', type: 'QUIZ' })).toEqual({ nom: 'Donnez un nom au quiz.' })
    expect(refusCreation({ depart: 'BIBLIOTHEQUE', nom: '', modele: '', type: 'DOCUMENT' })).toEqual({ modele: 'Choisissez un modèle.' })
    expect(refusCreation({ depart: 'BIBLIOTHEQUE', nom: '', modele: 'PROGRAMME', type: 'DOCUMENT' })).toBeNull()
  })

  it('destination : éditeur du bon type, brouillon avec le nom et la case signature', () => {
    const formation = { id: 7, intitule: 'Excel' }
    expect(destinationCreation({ formation, type: 'QUIZ', depart: 'BIBLIOTHEQUE', modele: '12' }))
      .toEqual({ lien: '/bibliotheque/formations/7/formulaires/12/nouveau', etat: null })
    expect(destinationCreation({ formation, type: 'QUIZ', depart: 'ZERO', nom: ' Quiz 1 ', signe: true }))
      .toEqual({ lien: '/bibliotheque/formations/7/quiz/nouveau', etat: { nom: 'Quiz 1', signe: false, formation } })
  })
})
