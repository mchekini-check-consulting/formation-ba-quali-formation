import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-240 « Dupliquer un questionnaire ou un quiz pour une formation » (RG14 à RG17, RG27, RG35, RG45, RG59 à RG61) :
// GET /formulaires/…, /formulaires/<id>/formations, POST /formations/<id>/formulaires/<id>/, GET /formations/<id>/
// formulaires/, POST …/reinitialiser, GET /bibliotheque/ et PUT /formulaires/<id>/ simulés
const BA = { id: 5, intitule: 'BA' }
const EXCEL = { id: 6, intitule: 'Excel' }
const CONTENU = { introduction: 'Merci', sections: [{ titre: '1. Avant', questions: [
  { texte: 'Les informations étaient claires', type: 'echelle_1_5', options: [], obligatoire: true }] }] }
const SATISFACTION = { id: 'origine-SATISFACTION_CHAUD', code_origine: 'SATISFACTION_CHAUD', type: 'QUESTIONNAIRE',
  nom: 'Satisfaction à chaud', statut: 'ORIGINE', contenu: CONTENU, date_maj: null, nom_fichier_importe: null,
  variables: [], nombre_questions: 1, parametres: null }
const COPIE = { ...SATISFACTION, id: 31, code_origine: null, statut: 'FORMATION', formation: BA,
  bibliotheque_id: 'origine-SATISFACTION_CHAUD', different: false }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ copie = null, dejaCrees = [], formationsAvecCopie = [] } = {}) {
  let copieEnregistree = copie
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/variables/')) return ok([])
    if (url.endsWith('/bibliotheque/')) return ok({ formations: copieEnregistree ? [BA] : [] })
    if (url.endsWith('/formulaires/?type=QUESTIONNAIRE')) return ok({ formulaires: [SATISFACTION] })
    if (url.endsWith('/formulaires/origine-SATISFACTION_CHAUD/formations')) {
      return ok({ disponibles: [BA, EXCEL].filter((f) => !dejaCrees.includes(f.id)), deja_crees: [BA, EXCEL].filter((f) => dejaCrees.includes(f.id)) })
    }
    if (url.endsWith('/formations/5/formulaires/origine-SATISFACTION_CHAUD/') && options.method === 'POST') {
      copieEnregistree = { ...COPIE, contenu: JSON.parse(options.body).contenu }
      return ok(copieEnregistree, 201)
    }
    if (url.endsWith('/formations/5/formulaires/origine-SATISFACTION_CHAUD/reinitialiser')) {
      copieEnregistree = { ...copieEnregistree, contenu: CONTENU, different: false }
      return ok(copieEnregistree)
    }
    if (url.endsWith('/formations/5/formulaires/')) return ok({ formation: BA, formulaires: copieEnregistree ? [copieEnregistree] : [] })
    if (url.endsWith('/formations/5/modeles/')) return ok({ formation: BA, modeles: [] })
    if (url.endsWith('/formulaires/31/')) {
      if (options.method === 'PUT') {
        copieEnregistree = { ...copieEnregistree, contenu: JSON.parse(options.body).contenu, different: true }
      }
      return ok(copieEnregistree)
    }
    if (url.endsWith('/formulaires/origine-SATISFACTION_CHAUD/')) {
      if (options.method === 'PUT') return ok({ ...SATISFACTION, statut: 'PERSONNALISE', formations_avec_leur_copie: formationsAvecCopie })
      return ok(SATISFACTION)
    }
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher(adresse, options) {
  const fetchMock = simulerBackend(options)
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return { fetchMock, router }
}
const appels = (fetchMock, methode) => fetchMock.mock.calls.filter(([, o]) => o?.method === methode)
async function ouvrirDupliquer() {
  const carte = await screen.findByRole('article', { name: 'Satisfaction à chaud' })
  fireEvent.click(within(carte).getByRole('button', { name: 'Dupliquer' }))
  return screen.findByRole('dialog', { name: 'Dupliquer « Satisfaction à chaud »' })
}
const boutonsEnHaut = () => [...document.querySelectorAll('.mod-actions button')].map((b) => b.textContent.trim())

describe('Dupliquer un questionnaire pour une formation (SCRUM-240)', () => {
  it('CA1 / CA5 : « Dupliquer » › BA : page de la copie, puis « Enregistrer » : Bibliothèque, tuile BA, message', async () => {
    const { fetchMock, router } = afficher('/bibliotheque/questionnaires')
    const fenetre = await ouvrirDupliquer()
    expect(fenetre.textContent).toContain('Créer une version propre à une formation, à partir de ce questionnaire. L’original ne change pas.')
    expect([...within(fenetre).getByRole('combobox', { name: 'Formation' }).options].map((o) => o.text)).toEqual(['BA', 'Excel'])
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer le modèle de la formation' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/5/formulaires/origine-SATISFACTION_CHAUD/nouveau'), { timeout: 5000 })
    // CA5 : même présentation qu'un questionnaire de la Bibliothèque, avec le nom de la formation à côté du titre
    // Pages ouvertes après une navigation : plus que la seconde par défaut quand toutes les suites tournent
    await screen.findByRole('article', { name: 'Satisfaction à chaud' }, { timeout: 5000 })
    expect(boutonsEnHaut()).toEqual(['Voir le questionnaire de la Bibliothèque', 'Créer un questionnaire', 'Enregistrer'])
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Satisfaction à chaudBA')
    expect(document.querySelector('.frm-meta').textContent).toBe('Modèle de la formation1 question')
    expect(screen.getByRole('navigation', { name: 'Fil d\'Ariane' }).textContent).toBe('Bibliothèque › BA › Satisfaction à chaud')
    expect(screen.getByRole('textbox', { name: 'Titre' }).disabled).toBe(true)
    expect(appels(fetchMock, 'POST')).toHaveLength(0) // RG35 : rien n'est créé avant « Enregistrer »
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Modèle de la formation « BA » créé.', {}, { timeout: 5000 })).toBeTruthy()
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque'), { timeout: 5000 })
    expect(await screen.findByRole('link', { name: 'Ouvrir le dossier BA' }, { timeout: 5000 })).toBeTruthy()
    const [[adresse]] = appels(fetchMock, 'POST')
    expect(adresse).toMatch(/\/formations\/5\/formulaires\/origine-SATISFACTION_CHAUD\/$/)
  }, 15000) // tout le parcours (fenêtre, page, enregistrement, Bibliothèque) : plus long sous couverture

  it('CA2 : dossier BA : la carte « Satisfaction à chaud », sans étiquette ni lien « Rétablir »', async () => {
    afficher('/bibliotheque/formations/5', { copie: COPIE })
    const carte = await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    expect(within(carte).queryByRole('button', { name: /Rétablir/ })).toBeNull()
    expect(carte.querySelector('.mod-statut-pastille')).toBeNull()
    expect(carte.querySelector('.mod-mini .pf-page')).toBeTruthy()
    expect(within(carte).getByRole('link', { name: 'Satisfaction à chaud' }).getAttribute('href')).toBe('/bibliotheque/formations/5/formulaires/31')
    expect(screen.queryByRole('button', { name: 'Dupliquer' })).toBeNull() // RG14
  })

  it('CA3 / RG61 : copie modifiée : lien « Rétablir le questionnaire de la Bibliothèque » ; confirmé : la carte reste, le lien disparaît', async () => {
    const { fetchMock } = afficher('/bibliotheque/formations/5', { copie: { ...COPIE, different: true } })
    const carte = await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    fireEvent.click(within(carte).getByRole('button', { name: 'Rétablir le questionnaire de la Bibliothèque' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Rétablir le questionnaire de la Bibliothèque ?' })
    expect(fenetre.textContent).toContain('Le modèle de la formation « BA » (satisfaction à chaud) sera remplacé par le questionnaire de la Bibliothèque actuel. Le modèle reste dans le dossier de la formation.')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Rétablir le questionnaire de la Bibliothèque' }))
    expect(await screen.findByText('Contenu du questionnaire de la Bibliothèque rétabli pour la formation « BA ».')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Rétablir le questionnaire de la Bibliothèque' })).toBeNull())
    expect(screen.getByRole('article', { name: 'Satisfaction à chaud' })).toBeTruthy()
    expect(appels(fetchMock, 'POST')[0][0]).toMatch(/\/formations\/5\/formulaires\/origine-SATISFACTION_CHAUD\/reinitialiser$/)
  })

  it('CA3 : modifier la copie et revenir au dossier : le lien apparaît', async () => {
    const { router } = afficher('/bibliotheque/formations/5/formulaires/31', { copie: COPIE })
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Question 1' }), { target: { value: 'Version BA' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Questionnaire enregistré.')).toBeTruthy()
    // Le message peut s'afficher avant que la page ne se sache enregistrée : attendre, sinon « ← Retour » est retenu
    await waitFor(() => expect(screen.queryByText('Modifications non enregistrées')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/5'), { timeout: 5000 })
    expect(await screen.findByRole('button', { name: 'Rétablir le questionnaire de la Bibliothèque' })).toBeTruthy()
  })

  it('CA4 / RG16 : BA a déjà sa copie : elle n’est plus proposée', async () => {
    afficher('/bibliotheque/questionnaires', { copie: COPIE, dejaCrees: [5] })
    const fenetre = await ouvrirDupliquer()
    expect([...within(fenetre).getByRole('combobox', { name: 'Formation' }).options].map((o) => o.text)).toEqual(['Excel'])
    expect(fenetre.textContent).toContain('Modèle de la formation déjà créé pour : BA.')
  })

  it('CA6 / RG59 : enregistrer « Satisfaction à chaud » dans la Bibliothèque : le message cite BA', async () => {
    afficher('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD', { formationsAvecCopie: ['BA'] })
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Questionnaire enregistré. La formation « BA » garde son propre modèle.')).toBeTruthy()
  })

  it('« Voir le questionnaire de la Bibliothèque » : la version de la Bibliothèque ; « Rétablir » seulement si la copie est différente', async () => {
    afficher('/bibliotheque/formations/5/formulaires/31', { copie: { ...COPIE, different: true } })
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    fireEvent.click(screen.getByRole('button', { name: 'Voir le questionnaire de la Bibliothèque' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Questionnaire de la Bibliothèque · Satisfaction à chaud' })
    await within(fenetre).findByRole('article')
    expect(within(fenetre).getAllByRole('button').map((b) => b.textContent)).toEqual(['Rétablir le questionnaire de la Bibliothèque', 'Fermer'])
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Rétablir le questionnaire de la Bibliothèque' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Rétablir le questionnaire de la Bibliothèque ?' }))
      .getByRole('button', { name: 'Rétablir le questionnaire de la Bibliothèque' }))
    expect(await screen.findByText('Contenu du questionnaire de la Bibliothèque rétabli pour la formation « BA ».')).toBeTruthy()
    expect(screen.queryByText('Modifications non enregistrées')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Voir le questionnaire de la Bibliothèque' }))
    const encore = await screen.findByRole('dialog', { name: 'Questionnaire de la Bibliothèque · Satisfaction à chaud' })
    expect(within(encore).getAllByRole('button').map((b) => b.textContent)).toEqual(['Fermer'])
  })

  it('nouvelle copie modifiée puis quittée : « Le modèle de la formation ne sera pas créé. », rien n’est créé', async () => {
    const { fetchMock, router } = afficher('/bibliotheque/formations/5/formulaires/origine-SATISFACTION_CHAUD/nouveau')
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Question 1' }), { target: { value: 'Version BA' } })
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Quitter sans enregistrer ?' })
    expect(fenetre.textContent).toContain('Le modèle de la formation ne sera pas créé.')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Quitter sans enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/5'))
    expect(appels(fetchMock, 'POST')).toHaveLength(0)
  })

  it('RG53 ter : « + Créer un questionnaire » depuis une copie ouvre un nouveau questionnaire de la Bibliothèque', async () => {
    const { router } = afficher('/bibliotheque/formations/5/formulaires/31', { copie: COPIE })
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    fireEvent.click(screen.getByRole('button', { name: 'Créer un questionnaire' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires/nouveau'))
  })

  it('formation déjà dotée ou inconnue à l’adresse d’une nouvelle copie : message', async () => {
    afficher('/bibliotheque/formations/5/formulaires/origine-SATISFACTION_CHAUD/nouveau', { dejaCrees: [5] })
    expect(await screen.findByText(/Cette formation a déjà sa copie de ce formulaire/)).toBeTruthy()
  })
})
