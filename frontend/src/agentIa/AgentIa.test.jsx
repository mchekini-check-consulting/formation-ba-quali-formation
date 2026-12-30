import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { detailQuestionnaire, evolution, resumeAnalyse, texteEnCours } from './serviceAgentIa'

// SCRUM-313 « Page Agent IA : analyser les questionnaires et les réclamations » : menu, page avant et après l'analyse,
// carte des actions proposées, IA indisponible, accès réservé au gestionnaire ; GET /agent-ia/ et POST simulés
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const AVANT = {
  prets: [
    { id: 'q-1', formation: 'Management d’équipe', type: 'Satisfaction à chaud', session: { debut: '2026-12-10', fin: '2026-12-12' }, nb_reponses: 12, reclamation: false },
    { id: 'q-2', formation: 'Excel – les bases', type: 'Satisfaction à froid', session: { debut: '2026-09-08', fin: '2026-09-08' }, nb_reponses: 8, reclamation: false },
    { id: 'r-3', formation: 'Word – les bases', type: 'Formulaire de réclamation', session: { debut: '2026-12-01', fin: '2026-12-02' }, nb_reponses: 1, reclamation: true, date_reception: '2026-12-21' },
    { id: 'q-4', formation: 'Management d’équipe', type: "Avis de l'entreprise cliente", session: { debut: '2026-12-10', fin: '2026-12-12' }, nb_reponses: 2, reclamation: false },
  ],
  en_cours: [{ formation: 'Gestion des conflits', type: 'Satisfaction à chaud', recues: 6, envoyees: 9, prochaine_relance: '2026-12-30' }],
  derniere_analyse: null, actions_proposees: [], compteur: 4,
}
const APRES = {
  prets: [], en_cours: [],
  derniere_analyse: { date: '2026-12-29', note: 4.4, niveau: 'Satisfaits', evolution: 0.3, nb_reponses: 23, nb_reclamations: 1, constats: [
    { couleur: 'POINT_FORT', texte: 'Les formateurs sont très appréciés', source: '11 stagiaires' },
    { couleur: 'A_AMELIORER', texte: 'Le jour 2 va trop vite', source: '5 stagiaires · Management d’équipe' },
    { couleur: 'DEMANDE_CLIENT', texte: 'Les entreprises souhaitent un bilan de présence', source: "Avis de l'entreprise" },
    { couleur: 'RECLAMATION', texte: '1 réclamation : convocation reçue sans plan d’accès', source: 'Formulaire de réclamation · Word – les bases' }] },
  actions_proposees: [
    { id: 1, texte: 'Envoyer un bilan de présence à l’entreprise à la fin de chaque session', origine: 'Communication', formation: 'Management d’équipe' },
    { id: 2, texte: 'Joindre le plan d’accès à chaque convocation', origine: 'Réclamation', formation: 'Word – les bases' }],
  compteur: 2,
}

function simuler({ role = 'GESTIONNAIRE', page = AVANT, analyse = () => ok(APRES) } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr', role, prenom: 'Camille', nom: 'L', organisme: { id: 3, raison_sociale: 'Centre' } })
    if (url.endsWith('/agent-ia/analyser/')) return analyse(options)
    if (url.endsWith('/agent-ia/')) return ok(page)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 29, 10)) })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

function ouvrir(adresse = '/agent-ia') {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return router
}
const carte = (nom) => screen.getByRole('region', { name: nom })

describe('menu « Agent IA » (SCRUM-313)', () => {
  it('gestionnaire : entrée cliquable avec le compteur violet', async () => {
    simuler()
    ouvrir('/tableau-de-bord')
    const lien = await screen.findByRole('link', { name: /Agent IA/ })
    expect(lien.getAttribute('href')).toBe('/agent-ia')
    await waitFor(() => expect(lien.querySelector('.nav-compteur-ia')?.textContent).toBe('4'))
  })

  it('autre compte : « Bientôt », et la page renvoie au tableau de bord', async () => {
    simuler({ role: 'UTILISATEUR' })
    const router = ouvrir()
    await waitFor(() => expect(router.state.location.pathname).toBe('/tableau-de-bord'))
    expect(screen.getByText('Agent IA').closest('.nav-bientot')).toBeTruthy()
  })
})

describe('page Agent IA (SCRUM-313)', () => {
  it('critères 1 et 2 : avant l’analyse : questionnaires prêts, ligne en cours grisée, bouton, propositions à venir', async () => {
    simuler()
    ouvrir()
    expect(await screen.findByText('4 nouveaux questionnaires')).toBeTruthy()
    expect(screen.getByText('Amélioration continue')).toBeTruthy()
    expect(screen.getByText('J’analyse les avis de vos stagiaires et vous propose des améliorations.')).toBeTruthy()
    const avis = carte('Ce que disent vos stagiaires et clients')
    expect(within(avis).getByText('4 questionnaires prêts à analyser')).toBeTruthy()
    const lignes = [...avis.querySelectorAll('.aia-ligne')].map((l) => l.textContent)
    expect(lignes).toEqual([
      'Management d’équipeSatisfaction à chaud · 10 au 12 déc.12 réponses', 'Excel – les basesSatisfaction à froid · 8 sept.8 réponses',
      'Word – les basesFormulaire de réclamation · reçu le 21/121 réclamation',
      "Management d’équipeAvis de l'entreprise cliente · 10 au 12 déc.2 réponses",
      'Gestion des conflitsSatisfaction à chaud · Réponses en cours (6 / 9) · relance automatique le 30/12Pas encore'])
    expect(avis.querySelector('.aia-ligne.en-cours')).toBeTruthy()
    expect(within(avis).getByRole('button', { name: 'Analyser les réponses' })).toBeTruthy()
    const propose = carte('Ce que je vous propose')
    expect(within(propose).getByText('Disponible après l’analyse')).toBeTruthy()
    expect(propose.querySelectorAll('.aia-attente span')).toHaveLength(3)
    expect(within(propose).getByText('Les actions d’amélioration apparaîtront ici.')).toBeTruthy()
    expect(screen.getByText('Données hébergées en Europe')).toBeTruthy()
  })

  it('critère 3 : « Analyser les réponses » : jauge 4,4, « Satisfaits », constats, « Analysé aujourd’hui », actions numérotées', async () => {
    let repondre
    simuler({ analyse: () => new Promise((r) => { repondre = r }) })
    ouvrir()
    fireEvent.click(await screen.findByRole('button', { name: 'Analyser les réponses' }))
    const attente = await screen.findByRole('dialog', { name: '✨ J’analyse vos questionnaires' })
    expect(within(attente).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Lecture des réponses',
      'Recherche des points forts et des points faibles', 'Propositions d’actions'])
    repondre(ok(APRES))
    expect(await screen.findByText('Analysé aujourd’hui')).toBeTruthy()
    const avis = carte('Ce que disent vos stagiaires et clients')
    expect(within(avis).getByText('23 réponses et 1 réclamation analysées · aujourd’hui')).toBeTruthy()
    expect(within(avis).getByRole('img', { name: 'Note de satisfaction : 4,4 sur 5' }).textContent).toBe('4,4sur 5')
    expect(within(avis).getByText('Satisfaits')).toBeTruthy()
    expect(within(avis).getByText('↗ +0,3 en 3 mois').className).toContain('hausse')
    expect(within(avis).getByText('Satisfaction à chaud · 3 derniers mois')).toBeTruthy()
    expect([...avis.querySelectorAll('.aia-constat')].map((c) => [c.querySelector('.aia-point').className, c.querySelector('small').textContent])).toEqual([
      ['aia-point vert', '11 stagiaires'], ['aia-point orange', '5 stagiaires · Management d’équipe'],
      ['aia-point bleu', "Avis de l'entreprise"], ['aia-point rouge', 'Formulaire de réclamation · Word – les bases']])
    const propose = carte('Ce que je vous propose')
    expect(within(propose).getByText('2 actions d’amélioration à valider')).toBeTruthy()
    expect([...propose.querySelectorAll('.aia-actions li')].map((li) => li.textContent)).toEqual([
      '01Envoyer un bilan de présence à l’entreprise à la fin de chaque sessionCommunication · Management d’équipe✓ Accepter✕',
      '02Joindre le plan d’accès à chaque convocationRéclamation · Word – les bases✓ Accepter✕'])
  })

  it('503 : message, la liste reste affichée', async () => {
    simuler({ analyse: () => ok({ code: 'IA_INDISPONIBLE' }, 503) })
    ouvrir()
    fireEvent.click(await screen.findByRole('button', { name: 'Analyser les réponses' }))
    expect(await screen.findByText('L’IA n’est pas disponible pour le moment, réessayez plus tard.')).toBeTruthy()
    expect(screen.getByText('4 questionnaires prêts à analyser')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('rien à analyser ; analyse sans note ni action', async () => {
    simuler({ page: { ...AVANT, prets: [], en_cours: [], compteur: 0 } })
    ouvrir()
    expect(await screen.findByText('Pas encore de réponses à analyser. Les questionnaires apparaîtront ici dès que les réponses seront reçues.')).toBeTruthy()
    cleanup()
    simuler({ page: { ...APRES, derniere_analyse: { ...APRES.derniere_analyse, date: '2026-12-20', note: null, niveau: null, evolution: null }, actions_proposees: [] } })
    ouvrir()
    expect(await screen.findByText('Analysé le 20/12')).toBeTruthy()
    expect(screen.getByText('Pas encore de note de satisfaction')).toBeTruthy()
    expect(screen.getByText('Plan d’amélioration à jour')).toBeTruthy()
    expect(screen.getByText('Votre plan d’amélioration est à jour')).toBeTruthy()
  })

  it('textes', () => {
    expect(evolution(-0.2)).toEqual({ texte: '↘ −0,2 en 3 mois', hausse: false })
    expect(evolution(null)).toBeNull()
    expect(texteEnCours({ recues: 1, envoyees: 3, prochaine_relance: null })).toBe('Réponses en cours (1 / 3)')
    expect(detailQuestionnaire(AVANT.prets[0])).toBe('Satisfaction à chaud · 10 au 12 déc.')
    expect(resumeAnalyse({ nb_reponses: 1, nb_reclamations: 0, date: '2026-12-01' }, '2026-12-29')).toBe('1 réponse analysée · le 01/12')
  })
})
