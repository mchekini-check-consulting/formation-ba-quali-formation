import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { oublierIaActive } from '../parametres/useIaActive'

// SCRUM-312 « Générer un quiz avec l'IA depuis « Créer un document » d'une formation » : option « ✦ Avec l'IA » (Quiz
// seulement), réglages, génération, éditeur du nouveau quiz de la formation (relecture de SCRUM-311), enregistrement.
// GET /formations/, /formations/<id>/modeles/, /formations/<id>/formulaires/, /organisme/parametres/, POST
// /formulaires/ia/quiz/ et POST /formations/<id>/documents/ simulés
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const EXCEL = { id: 7, intitule: 'Excel – niveau intermédiaire', statut: 'VALIDEE',
  objectifs: ['Utiliser RECHERCHEX', 'Créer un TCD', 'Concevoir un graphique', 'Fiabiliser un fichier'].map((libelle, i) => ({ lettre: 'ABCD'[i], libelle })),
  sequences: [{ id: 21, titre: 'Rappels', objectifs: ['A'] }, { id: 22, titre: 'Fonctions', objectifs: ['A'] }, { id: 23, titre: 'Tableaux croisés', objectifs: ['B'] }] }
const SANS_OBJECTIF = { id: 8, intitule: 'Word – les bases', statut: 'BROUILLON', objectifs: [], sequences: [] }
const SANS_PROGRAMME = { ...EXCEL, id: 9, intitule: 'Gestion des conflits', sequences: [] }
const q = (texte, objectif) => ({ texte, type: 'choix_unique_note', options: ['Un', 'Deux', 'Trois'], bonnes_reponses: [1], points: 1,
  objectif, obligatoire: true, ia: true })
const QUIZ = { nom: 'Évaluation des acquis – Excel – niveau intermédiaire', introduction: 'Ce quiz vérifie que vous avez atteint les objectifs de la formation.',
  sections: [{ titre: 'Évaluation des acquis', questions: [q('Q1', 1), q('Q2', 2), q('Q3', 3), q('Q4', 4), q('Q5', 1)] }] }

function simuler({ iaActive = true, quiz = () => ok(QUIZ) } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/organisme/parametres/')) return ok({ identite: { ia_active: iaActive } })
    if (url.endsWith('/variables/')) return ok([])
    if (url.endsWith('/formations/')) return ok([EXCEL, SANS_OBJECTIF, SANS_PROGRAMME])
    if (url.includes('/formulaires/ia/quiz/')) return quiz(options)
    if (/\/formations\/\d+\/documents\/$/.test(url) && options.method === 'POST') return ok({ ...JSON.parse(options.body), id: 30, statut: 'FORMATION', formation: EXCEL }, 201)
    if (/\/formations\/\d+\/formulaires\/$/.test(url)) return ok({ formation: EXCEL, formulaires: [] })
    const dossier = url.match(/\/formations\/(\d+)\/modeles\/$/)
    if (dossier) return ok({ formation: [EXCEL, SANS_OBJECTIF, SANS_PROGRAMME].find((f) => String(f.id) === dossier[1]), modeles: [] })
    if (url.endsWith('/modeles/')) return ok({ modeles: [] })
    if (url.includes('/formulaires/?type=')) return ok({ formulaires: [] })
    return ok({ id: 1, email: 'camille@organisme.fr', role: 'GESTIONNAIRE' })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); oublierIaActive() })

async function ouvrir(id = 7) {
  const router = createMemoryRouter(routes, { initialEntries: [`/bibliotheque/formations/${id}`] })
  render(<RouterProvider router={router} />)
  fireEvent.click(await screen.findByRole('button', { name: /Créer un document/ }))
  return router
}
const fenetre = () => screen.getByRole('dialog', { name: /^Créer un document/ })
const departs = () => within(fenetre()).getAllByRole('radio', { name: /^(✦ Avec l’IA|À partir)/ }).map((r) => r.closest('label').querySelector('b').textContent)
const choisirQuiz = () => fireEvent.click(within(fenetre()).getByRole('radio', { name: /Quiz/ }))
const optionIa = () => within(fenetre()).getByRole('radio', { name: /Avec l’IA/ })
const posts = (fetchMock, motif) => fetchMock.mock.calls.filter(([u, o]) => o?.method === 'POST' && motif.test(u))

describe('option « ✦ Avec l’IA » de « Créer un document » (SCRUM-312)', () => {
  it('critères 1 et 2 : Quiz : option IA en premier et choisie ; Document ou Questionnaire : pas d’option IA', async () => {
    simuler()
    await ouvrir()
    expect(within(fenetre()).queryByRole('radio', { name: /Avec l’IA/ })).toBeNull()
    choisirQuiz()
    await waitFor(() => expect(optionIa().checked).toBe(true))
    expect(departs()).toEqual(['✦ Avec l’IA, à partir des objectifs de la formation', 'À partir de zéro', 'À partir de la Bibliothèque'])
    expect(within(fenetre()).getByText('Une question au moins par objectif. Vous relisez avant d’enregistrer.')).toBeTruthy()
    expect(within(fenetre()).queryByLabelText('Nom du quiz')).toBeNull()
    expect(within(fenetre()).getByRole('button', { name: '✨ Générer le quiz' })).toBeTruthy()
    fireEvent.click(within(fenetre()).getByRole('radio', { name: /Questionnaire/ }))
    expect(within(fenetre()).queryByRole('radio', { name: /Avec l’IA/ })).toBeNull()
    expect(within(fenetre()).getByRole('radio', { name: /À partir de zéro/ }).checked).toBe(true)
    expect(within(fenetre()).getByRole('button', { name: 'Créer' })).toBeTruthy()
  })

  it('IA désactivée : pas d’option IA', async () => {
    simuler({ iaActive: false })
    await ouvrir()
    choisirQuiz()
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringMatching(/organisme\/parametres\/$/), expect.anything()))
    expect(within(fenetre()).queryByRole('radio', { name: /Avec l’IA/ })).toBeNull()
  })

  it('critère 5 : formation sans objectif : option grisée avec le message, « À partir de zéro » choisi', async () => {
    simuler()
    await ouvrir(8)
    choisirQuiz()
    expect(await within(fenetre()).findByText('Ajoutez d’abord des objectifs à la formation.')).toBeTruthy()
    expect(optionIa().disabled).toBe(true)
    expect(within(fenetre()).getByRole('radio', { name: /À partir de zéro/ }).checked).toBe(true)
    expect(within(fenetre()).getByLabelText('Nom du quiz')).toBeTruthy()
  })

  it('sans programme : « Fin de module » désactivé', async () => {
    simuler()
    await ouvrir(9)
    choisirQuiz()
    await waitFor(() => expect(optionIa().checked).toBe(true))
    const moment = within(fenetre()).getByRole('combobox', { name: 'Moment' })
    expect([...moment.options].map((o) => [o.text, o.disabled])).toEqual([['Fin de formation (évaluation des acquis)', false],
      ['Fin de module — la formation n’a pas de programme', true]])
  })

  it('critère 4 : fin de module : au moins une séquence ; 2 séquences cochées envoyées avec FIN_MODULE', async () => {
    const fetchMock = simuler()
    await ouvrir()
    choisirQuiz()
    await waitFor(() => expect(optionIa().checked).toBe(true))
    fireEvent.change(within(fenetre()).getByRole('combobox', { name: 'Moment' }), { target: { value: 'FIN_MODULE' } })
    fireEvent.click(within(fenetre()).getByRole('button', { name: '✨ Générer le quiz' }))
    expect((await within(fenetre()).findByRole('alert')).textContent).toBe('Cochez au moins une séquence du module.')
    expect(posts(fetchMock, /ia\/quiz/)).toHaveLength(0)
    fireEvent.click(within(fenetre()).getByRole('checkbox', { name: /^Rappels/ }))
    fireEvent.click(within(fenetre()).getByRole('checkbox', { name: /^Fonctions/ }))
    fireEvent.click(within(fenetre()).getByRole('button', { name: '✨ Générer le quiz' }))
    await waitFor(() => expect(posts(fetchMock, /ia\/quiz/)).toHaveLength(1))
    expect(JSON.parse(posts(fetchMock, /ia\/quiz/)[0][1].body)).toEqual({ formation: 7, type: 'FIN_MODULE', sequences: [21, 22], nombre: 5, types: 'SIMPLES' })
  })

  it('503 : message dans la fenêtre, qui reste ouverte avec les choix', async () => {
    simuler({ quiz: () => ok({ code: 'IA_INDISPONIBLE' }, 503) })
    await ouvrir()
    choisirQuiz()
    await waitFor(() => expect(optionIa().checked).toBe(true))
    fireEvent.change(within(fenetre()).getByRole('combobox', { name: 'Nombre de questions' }), { target: { value: '10' } })
    fireEvent.click(within(fenetre()).getByRole('button', { name: '✨ Générer le quiz' }))
    expect((await within(fenetre()).findByRole('alert')).textContent).toBe('L’IA n’est pas disponible pour le moment, réessayez plus tard.')
    expect(within(fenetre()).getByRole('combobox', { name: 'Nombre de questions' }).value).toBe('10')
  })
})

describe('éditeur du quiz proposé pour la formation (SCRUM-312)', () => {
  async function generer() {
    const fetchMock = simuler()
    const router = await ouvrir()
    choisirQuiz()
    await waitFor(() => expect(optionIa().checked).toBe(true))
    fireEvent.click(within(fenetre()).getByRole('button', { name: '✨ Générer le quiz' }))
    await screen.findByText('L’IA a préparé 5 questions à partir de la formation « Excel – niveau intermédiaire »')
    return { fetchMock, router }
  }

  it('critère 3 : l’éditeur du nouveau quiz de la formation s’ouvre avec 5 questions violettes, sans carte IA', async () => {
    const { router } = await generer()
    expect(router.state.location.pathname).toBe('/bibliotheque/formations/7/quiz/nouveau')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Évaluation des acquis – Excel – niveau intermédiaire')
    expect(document.querySelectorAll('.pm-question.pm-ia')).toHaveLength(5)
    expect(screen.queryByRole('region', { name: 'Générer avec l’IA' })).toBeNull()
  })

  it('« Enregistrer » avant relecture refusé ; « Tout garder » puis « Enregistrer » : quiz créé pour la formation', async () => {
    const { fetchMock } = await generer()
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText('Relisez d’abord les questions marquées (ou « Tout garder »)')).toBeTruthy()
    expect(posts(fetchMock, /documents\/$/)).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Tout garder' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Quiz enregistré dans les documents de la formation')).toBeTruthy()
    const corps = JSON.parse(posts(fetchMock, /formations\/7\/documents\/$/)[0][1].body)
    expect([corps.type, corps.depart, corps.nom, corps.contenu.sections[0].questions.length]).toEqual(['QUIZ', 'ZERO', QUIZ.nom, 5])
  })

  it('critère 6 : quitter sans enregistrer : « Le quiz ne sera pas créé. », aucun enregistrement', async () => {
    const { fetchMock, router } = await generer()
    // La protection « Quitter sans enregistrer ? » s'installe juste après l'affichage de la page
    await new Promise((r) => { setTimeout(r, 100) })
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    const confirmer = await screen.findByRole('dialog', { name: /Quitter sans enregistrer/ })
    expect(within(confirmer).getByText('Le quiz ne sera pas créé.')).toBeTruthy()
    fireEvent.click(within(confirmer).getByRole('button', { name: /Quitter/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/7'))
    expect(posts(fetchMock, /documents\/$/)).toHaveLength(0)
  })
})
