import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { texteEnCoursPlan } from './serviceAgentIa'

// SCRUM-314 « Accepter ou écarter les actions d'amélioration proposées par l'Agent IA » : fenêtres de décision,
// carte et compteur du menu mis à jour, plan à jour, erreurs 409 et autres ; GET et POST /agent-ia/... simulés
// Parcours de plusieurs fenêtres : plus de temps d'attente quand toute la suite tourne en même temps
configure({ asyncUtilTimeout: 4000 })
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const ACTIONS = [
  { id: 1, texte: 'Ajouter 30 min d’exercices pratiques le jour 2', origine: 'Rythme · 5 stagiaires', formation: 'Management d’équipe' },
  { id: 2, texte: 'Envoyer un bilan de présence à l’entreprise', origine: 'Communication', formation: 'Management d’équipe' },
  { id: 3, texte: 'Joindre le plan d’accès à chaque convocation', origine: 'Réclamation', formation: 'Word – les bases' },
]
const ANALYSE = { date: '2026-12-29', note: 4.4, niveau: 'Satisfaits', evolution: 0.3, nb_reponses: 23, nb_reclamations: 1, constats: [] }
const page = (actions, enCours = 0) => ({ prets: [], en_cours: [], derniere_analyse: ANALYSE, actions_proposees: actions,
  compteur: actions.length, plan: { en_cours: enCours } })

function simuler({ actions = ACTIONS, decision } = {}) {
  let restantes = [...actions]
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr', role: 'GESTIONNAIRE', prenom: 'Camille', nom: 'L', organisme: { id: 3, raison_sociale: 'Centre' } })
    if (url.endsWith('/agent-ia/responsables/')) return ok([{ id: 1, nom: 'Camille L' }, { id: 7, nom: 'Léa Martin' }])
    const id = url.match(/actions\/(\d+)\/(accepter|ecarter)\/$/)
    if (id) {
      if (decision) return decision(options)
      restantes = restantes.filter((a) => a.id !== Number(id[1]))
      return ok(page(restantes, actions.length - restantes.length))
    }
    if (url.endsWith('/agent-ia/')) return ok(page(restantes))
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const appelsDecision = (f) => f.mock.calls.filter(([url]) => /actions\/\d+\//.test(url))
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 29, 10)) })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

function ouvrir() {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/agent-ia'] })} />)
}
const carte = () => screen.getByRole('region', { name: 'Ce que je vous propose' })
const numeros = () => [...carte().querySelectorAll('.aia-actions li')].map((li) => `${li.querySelector('.aia-num').textContent} ${li.querySelector('b').textContent}`)
const compteurMenu = () => screen.getByRole('link', { name: /Agent IA/ }).querySelector('.nav-compteur-ia')?.textContent

describe('décisions sur les actions proposées (SCRUM-314)', () => {
  it('accepter : champs obligatoires, puis l’action quitte la carte, numéros et compteur mis à jour', async () => {
    const f = simuler()
    ouvrir()
    await waitFor(() => expect(compteurMenu()).toBe('3'))
    expect(screen.queryByRole('button', { name: /Tout accepter/ })).toBeNull()
    fireEvent.click(within(carte()).getAllByRole('button', { name: '✓ Accepter' })[0])
    const fenetre = await screen.findByRole('dialog', { name: 'Ajouter au plan d’amélioration' })
    expect(within(fenetre).getByText('Ajouter 30 min d’exercices pratiques le jour 2')).toBeTruthy()
    expect(within(fenetre).getByText('Un plan daté, avec un responsable, est attendu à l’audit (indicateur 32).')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ajouter au plan' }))
    expect(within(fenetre).getByRole('alert').textContent).toBe('Choisissez le responsable et la date')
    expect(appelsDecision(f)).toHaveLength(0)
    const liste = within(fenetre).getByLabelText('Responsable *')
    await waitFor(() => expect(liste.querySelectorAll('option')).toHaveLength(3))
    expect(liste.value).toBe('')
    fireEvent.change(liste, { target: { value: '7' } })
    fireEvent.change(within(fenetre).getByLabelText('À faire avant le *'), { target: { value: '2027-01-31' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ajouter au plan' }))
    expect(await screen.findByText('Ajoutée au plan d’amélioration')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(JSON.parse(appelsDecision(f)[0][1].body)).toEqual({ responsable: 7, echeance: '2027-01-31' })
    expect(numeros()).toEqual(['01 Envoyer un bilan de présence à l’entreprise', '02 Joindre le plan d’accès à chaque convocation'])
    expect(within(carte()).getByText('2 actions d’amélioration à valider')).toBeTruthy()
    expect(compteurMenu()).toBe('2')
  })

  it('date passée refusée dans la fenêtre', async () => {
    const f = simuler()
    ouvrir()
    fireEvent.click((await within(await screen.findByRole('region', { name: 'Ce que je vous propose' })).findAllByRole('button', { name: '✓ Accepter' }))[0])
    const fenetre = await screen.findByRole('dialog')
    await waitFor(() => expect(within(fenetre).getByLabelText('Responsable *').querySelectorAll('option')).toHaveLength(3))
    fireEvent.change(within(fenetre).getByLabelText('Responsable *'), { target: { value: '1' } })
    fireEvent.change(within(fenetre).getByLabelText('À faire avant le *'), { target: { value: '2026-12-01' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ajouter au plan' }))
    expect(within(fenetre).getByRole('alert').textContent).toBe('La date doit être aujourd’hui ou plus tard')
    expect(appelsDecision(f)).toHaveLength(0)
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('écarter : motif obligatoire, puis l’action quitte la carte', async () => {
    const f = simuler()
    ouvrir()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Écarter cette proposition' }))[1])
    const fenetre = await screen.findByRole('dialog', { name: 'Écarter cette proposition' })
    expect(within(fenetre).getAllByRole('radio').map((r) => [r.value, r.checked])).toEqual([
      ['Déjà fait ou en cours', false], ['Pas prioritaire pour le moment', false], ['Pas pertinent', false]])
    expect(within(fenetre).getByText('La décision reste visible pour l’audit.')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Écarter' }))
    expect(within(fenetre).getByRole('alert').textContent).toBe('Choisissez un motif')
    expect(appelsDecision(f)).toHaveLength(0)
    fireEvent.click(within(fenetre).getByLabelText('Pas prioritaire pour le moment'))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Écarter' }))
    expect(await screen.findByText('Proposition écartée')).toBeTruthy()
    expect(appelsDecision(f)[0][0]).toMatch(/\/agent-ia\/actions\/2\/ecarter\/$/)
    expect(JSON.parse(appelsDecision(f)[0][1].body)).toEqual({ motif: 'Pas prioritaire pour le moment' })
    expect(numeros()).toEqual(['01 Ajouter 30 min d’exercices pratiques le jour 2', '02 Joindre le plan d’accès à chaque convocation'])
  })

  it('dernière action décidée : plan à jour, « N actions en cours », pas de « Voir le plan »', async () => {
    simuler({ actions: [ACTIONS[0]] })
    ouvrir()
    fireEvent.click(await screen.findByRole('button', { name: 'Écarter cette proposition' }))
    fireEvent.click(await screen.findByLabelText('Pas pertinent'))
    fireEvent.click(screen.getByRole('button', { name: 'Écarter' }))
    expect(await screen.findByText('Votre plan d’amélioration est à jour')).toBeTruthy()
    expect(within(carte()).getByText('Plan d’amélioration à jour')).toBeTruthy()
    expect(within(carte()).getByText('1 action en cours')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Voir le plan/ })).toBeNull()
    expect([texteEnCoursPlan(0), texteEnCoursPlan(3)]).toEqual(['', '3 actions en cours'])
  })

  it('409 : message et rechargement ; 400 : message dans la fenêtre ; autre erreur : message', async () => {
    let reponse = ok({ code: 'DEJA_DECIDEE', detail: 'Cette action a déjà été décidée' }, 409)
    const f = simuler({ decision: () => reponse })
    ouvrir()
    const lectures = () => f.mock.calls.filter(([url]) => url.endsWith('/agent-ia/')).length
    await screen.findAllByRole('button', { name: 'Écarter cette proposition' })
    const avant = lectures()
    const ecarter = async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Écarter cette proposition' })[0])
      fireEvent.click(await screen.findByLabelText('Pas pertinent'))
      fireEvent.click(screen.getByRole('button', { name: 'Écarter' }))
    }
    await ecarter()
    expect(await screen.findByText('Cette action a déjà été décidée')).toBeTruthy()
    await waitFor(() => expect(lectures()).toBe(avant + 1))
    reponse = ok({ code: 'MOTIF_MANQUANT', detail: 'Choisissez un motif' }, 400)
    await ecarter()
    expect((await within(await screen.findByRole('dialog')).findByRole('alert')).textContent).toBe('Choisissez un motif')
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
    reponse = ok({}, 500)
    await ecarter()
    expect(await screen.findByText('La décision n’a pas pu être enregistrée, réessayez.')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
