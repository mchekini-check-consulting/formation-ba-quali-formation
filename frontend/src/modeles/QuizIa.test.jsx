import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { oublierIaActive } from '../parametres/useIaActive'

// SCRUM-311 « Générer un quiz avec l'IA dans la Bibliothèque » : carte du Nouveau quiz, fenêtre « Générer un quiz avec
// l'IA », questions proposées (« ✓ Garder », « Supprimer », « Tout garder »), enregistrement ; GET /formations/,
// /organisme/parametres/, /variables/, POST /formulaires/ia/quiz/ et POST /formulaires/ simulés
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const lettres = ['A', 'B', 'C', 'D']
const EXCEL = { id: 3, intitule: 'Excel – niveau intermédiaire', statut: 'VALIDEE',
  objectifs: ['Utiliser RECHERCHEX', 'Créer un TCD', 'Concevoir un graphique', 'Fiabiliser un fichier'].map((libelle, i) => ({ lettre: lettres[i], libelle })),
  sequences: [{ id: 11, titre: 'Rappels', objectifs: ['A'] }, { id: 12, titre: 'Tableaux croisés', objectifs: ['B'] }] }
const SANS_OBJECTIF = { id: 4, intitule: 'Word – les bases', statut: 'BROUILLON', objectifs: [], sequences: [] }
const SANS_PROGRAMME = { ...EXCEL, id: 5, intitule: 'Gestion des conflits', sequences: [] }
const ARCHIVEE = { ...EXCEL, id: 6, intitule: 'Ancienne formation', statut: 'ARCHIVEE' }
const q = (texte, objectif) => ({ texte, type: 'choix_unique_note', options: ['Un', 'Deux', 'Trois'], bonnes_reponses: [1], points: 1,
  objectif, obligatoire: true, ia: true })
const QUIZ = { nom: 'Évaluation des acquis – Excel – niveau intermédiaire', introduction: 'Ce quiz vérifie que vous avez atteint les objectifs de la formation.',
  sections: [{ titre: 'Évaluation des acquis', questions: [q('Q1', 1), q('Q2', 2), q('Q3', 3), q('Q4', 4), q('Q5', 1)] }] }

function simuler({ iaActive = true, quiz = () => ok(QUIZ) } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/organisme/parametres/')) return ok({ identite: { ia_active: iaActive } })
    if (url.endsWith('/variables/')) return ok([])
    if (url.endsWith('/formations/')) return ok([EXCEL, SANS_OBJECTIF, SANS_PROGRAMME, ARCHIVEE])
    if (url.includes('/formulaires/ia/quiz/')) return quiz(options)
    if (url.endsWith('/formulaires/') && options.method === 'POST') return ok({ ...JSON.parse(options.body), id: 9, statut: 'CREE' }, 201)
    if (url.includes('/formulaires/?type=QUIZ')) return ok({ formulaires: [] })
    return ok({ id: 1, email: 'camille@organisme.fr', role: 'GESTIONNAIRE' })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); oublierIaActive() })

async function ouvrir(entree = '/bibliotheque/quiz/nouveau') {
  const router = createMemoryRouter(routes, { initialEntries: [entree] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('article')
  return router
}
const fenetre = () => screen.getByRole('dialog', { name: '✨ Générer un quiz avec l’IA' })
const questions = () => [...document.querySelectorAll('.pm-question')]
const resume = () => document.querySelector('.frm-meta').textContent
async function generer(fetchMock) {
  fireEvent.click(await screen.findByRole('button', { name: '✨ Générer le quiz' }))
  await within(fenetre()).findByRole('option', { name: 'Excel – niveau intermédiaire' })
  fireEvent.click(within(fenetre()).getByRole('button', { name: '✨ Générer' }))
  await screen.findByText('L’IA a préparé 5 questions à partir de la formation « Excel – niveau intermédiaire »')
  return fetchMock.mock.calls.filter(([u]) => u.includes('/formulaires/ia/quiz/'))
}

describe('carte et fenêtre « Générer un quiz avec l’IA » (SCRUM-311)', () => {
  it('RG1 : carte au-dessus de « Importer mon quiz », seulement si l’IA est activée', async () => {
    simuler()
    await ouvrir()
    const carte = await screen.findByRole('region', { name: 'Générer avec l’IA' })
    expect(within(carte).getByText('À partir des objectifs d’une de vos formations.')).toBeTruthy()
    expect(carte.compareDocumentPosition(screen.getAllByText(/Importer mon quiz/)[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    cleanup(); oublierIaActive()
    simuler({ iaActive: false })
    await ouvrir()
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringMatching(/organisme\/parametres\/$/), expect.anything()))
    expect(screen.queryByRole('region', { name: 'Générer avec l’IA' })).toBeNull()
  })

  it('critères 3 et 7 : formation sans objectif grisée, fin de module sans programme désactivé, pas de positionnement', async () => {
    simuler()
    await ouvrir()
    fireEvent.click(await screen.findByRole('button', { name: '✨ Générer le quiz' }))
    const liste = await within(fenetre()).findByRole('combobox', { name: 'À partir de quelle formation ?' })
    expect([...liste.options].map((o) => [o.text, o.disabled])).toEqual([['Choisir une formation…', true],
      ['Excel – niveau intermédiaire', false], ['Word – les bases — ajoutez d’abord des objectifs à la formation', true],
      ['Gestion des conflits', false]])
    expect(liste.value).toBe('3')
    expect(within(fenetre()).getAllByRole('radio').map((r) => r.textContent)).toEqual([
      '🏁Évaluation des acquis (fin de formation)Une question par objectif au moins. Résultats repris sur l’attestation.',
      '📘Quiz de fin de modulePour vérifier une partie de la formation.'])
    expect(within(fenetre()).getByText('Le positionnement avant la formation se fait avec le questionnaire « Analyse du besoin et positionnement ».')).toBeTruthy()
    fireEvent.change(liste, { target: { value: '5' } })
    expect(within(fenetre()).getByRole('radio', { name: /Quiz de fin de module/ }).disabled).toBe(true)
    expect(within(fenetre()).getByText('La formation n’a pas encore de programme.')).toBeTruthy()
  })

  it('critère 2 : fin de module : séquences à cocher, au moins une, envoyées au serveur', async () => {
    const fetchMock = simuler()
    await ouvrir()
    fireEvent.click(await screen.findByRole('button', { name: '✨ Générer le quiz' }))
    await within(fenetre()).findByRole('option', { name: 'Excel – niveau intermédiaire' })
    fireEvent.click(within(fenetre()).getByRole('radio', { name: /Quiz de fin de module/ }))
    fireEvent.click(within(fenetre()).getByRole('button', { name: '✨ Générer' }))
    expect(within(fenetre()).getByRole('alert').textContent).toBe('Cochez au moins une séquence du module.')
    fireEvent.click(within(fenetre()).getByRole('checkbox', { name: /^Rappels/ }))
    fireEvent.change(within(fenetre()).getByRole('combobox', { name: 'Nombre de questions' }), { target: { value: '10' } })
    fireEvent.change(within(fenetre()).getByRole('combobox', { name: 'Types de questions' }), { target: { value: 'TOUS_NOTES' } })
    fireEvent.click(within(fenetre()).getByRole('button', { name: '✨ Générer' }))
    await screen.findByText(/L’IA a préparé 5 questions/)
    const appel = fetchMock.mock.calls.find(([u]) => u.includes('/formulaires/ia/quiz/'))
    expect(JSON.parse(appel[1].body)).toEqual({ formation: 3, type: 'FIN_MODULE', sequences: [11], nombre: 10, types: 'TOUS_NOTES' })
  })

  it('erreurs : message du serveur dans la fenêtre, 503 : IA indisponible', async () => {
    simuler({ quiz: () => ok({ code: 'TROP_D_OBJECTIFS', detail: 'Un quiz évalue les objectifs 1 à 5.' }, 400) })
    await ouvrir()
    fireEvent.click(await screen.findByRole('button', { name: '✨ Générer le quiz' }))
    await within(fenetre()).findByRole('option', { name: 'Excel – niveau intermédiaire' })
    fireEvent.click(within(fenetre()).getByRole('button', { name: '✨ Générer' }))
    expect((await within(fenetre()).findByRole('alert')).textContent).toBe('Un quiz évalue les objectifs 1 à 5.')
    vi.stubGlobal('fetch', vi.fn(async () => ok({ code: 'IA_INDISPONIBLE' }, 503)))
    fireEvent.click(within(fenetre()).getByRole('button', { name: '✨ Générer' }))
    await waitFor(() => expect(within(fenetre()).getByRole('alert').textContent).toBe('L’IA n’est pas disponible pour le moment, réessayez plus tard.'))
  })
})

describe('questions proposées (SCRUM-311)', () => {
  it('critères 1 et 4 : 5 questions violettes avec leur objectif, « Supprimer » met à jour le nombre de questions', async () => {
    const fetchMock = simuler()
    await ouvrir()
    await generer(fetchMock)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Évaluation des acquis – Excel – niveau intermédiaire')
    expect(questions()).toHaveLength(5)
    expect(questions().every((x) => x.classList.contains('pm-ia'))).toBe(true)
    expect(questions().map((x) => x.querySelector('.pm-objectif-ia').textContent)).toEqual(['Objectif 1', 'Objectif 2', 'Objectif 3', 'Objectif 4', 'Objectif 1'])
    expect(screen.getByText(/5 questions à relire \(marquées d’une barre\)/)).toBeTruthy()
    expect(resume()).toContain('5 questions')
    fireEvent.click(within(questions()[1]).getByRole('button', { name: 'Supprimer' }))
    expect(questions()).toHaveLength(4)
    expect(resume()).toContain('4 questions')
    fireEvent.click(within(questions()[0]).getByRole('button', { name: '✓ Garder' }))
    expect(questions()[0].classList.contains('pm-ia')).toBe(false)
    expect(screen.getByText(/3 questions à relire/)).toBeTruthy()
    // Une question modifiée est gardée ; « Modifier » place le curseur dans la question
    fireEvent.click(within(questions()[1]).getByRole('button', { name: 'Modifier' }))
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Question 2' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Question 2' }), { target: { value: 'Q3 reformulée' } })
    expect(questions()[1].classList.contains('pm-ia')).toBe(false)
  })

  it('critères 5 et 6 : « Enregistrer » avant relecture refusé ; « Tout garder » puis « Enregistrer » : quiz créé', async () => {
    const fetchMock = simuler()
    const router = await ouvrir()
    await generer(fetchMock)
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText('Relisez d’abord les questions marquées (ou « Tout garder »)')).toBeTruthy()
    expect(fetchMock.mock.calls.some(([u, o]) => u.endsWith('/formulaires/') && o?.method === 'POST')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Tout garder' }))
    expect(screen.queryByText(/questions à relire/)).toBeNull()
    expect(document.querySelectorAll('.pm-ia')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Quiz enregistré dans Bibliothèque › Quiz')).toBeTruthy()
    const corps = JSON.parse(fetchMock.mock.calls.find(([u, o]) => u.endsWith('/formulaires/') && o?.method === 'POST')[1].body)
    expect([corps.type, corps.nom, corps.contenu.sections[0].questions.length, corps.parametres.seuil]).toEqual(['QUIZ', QUIZ.nom, 5, 70])
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/quiz'))
  })

  it('questions déjà saisies : « Remplacer les questions actuelles ? »', async () => {
    const fetchMock = simuler()
    await ouvrir()
    fireEvent.change(await screen.findByRole('textbox', { name: 'Question 1' }), { target: { value: 'Ma question' } })
    fireEvent.click(await screen.findByRole('button', { name: '✨ Générer le quiz' }))
    await within(fenetre()).findByRole('option', { name: 'Excel – niveau intermédiaire' })
    fireEvent.click(within(fenetre()).getByRole('button', { name: '✨ Générer' }))
    const confirmer = await screen.findByRole('dialog', { name: 'Remplacer les questions actuelles ?' })
    fireEvent.click(within(confirmer).getByRole('button', { name: 'Annuler' }))
    expect(screen.getByRole('textbox', { name: 'Question 1' }).value).toBe('Ma question')
    expect(fetchMock).toHaveBeenCalled()
  })

  it('« ✨ Préparer le quiz » de « Formation créée ✓ » : fenêtre ouverte avec la formation choisie', async () => {
    simuler()
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [{ pathname: '/bibliotheque/quiz/nouveau', state: { quizIa: { formation: 5 } } }] })} />)
    const liste = await screen.findByRole('combobox', { name: 'À partir de quelle formation ?' })
    await waitFor(() => expect(liste.value).toBe('5'))
    expect(within(fenetre()).getByRole('radio', { name: /Évaluation des acquis/ }).getAttribute('aria-checked')).toBe('true')
  })
})
