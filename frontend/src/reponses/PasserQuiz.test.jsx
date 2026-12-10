import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { deplacer, estVide, libelleScore, nombreFr, reponsesAEnvoyer } from './reglesReponse'

// SCRUM-277 « Passer un quiz reçu par e-mail » : même page publique /repondre/<lien> ; GET et POST /reponses/<lien>/
// simulés. Le quiz affiché n'a pas ses bonnes réponses ; elles n'arrivent qu'avec la correction, après l'envoi.
const QUIZ = {
  nom: 'Quiz Excel', introduction: '', type: 'QUIZ',
  sections: [
    { titre: 'Bases', questions: [
      { texte: 'Capitale ?', type: 'choix_unique_note', options: ['A', 'B', 'C'], obligatoire: true, points: 2 },
      { texte: 'Lesquelles ?', type: 'choix_multiple_note', options: ['A', 'B', 'C', 'D'], obligatoire: true, points: 4 },
    ] },
    { titre: 'Suite', questions: [
      { texte: 'Dans l’ordre', type: 'ordre_note', options: ['Deux', 'Trois', 'Un'], obligatoire: true, points: 3 },
      { texte: 'Expliquez', type: 'texte_long_corrige', options: [], obligatoire: false, points: 5 },
    ] },
  ],
}
const CORRIGE = { ...QUIZ, sections: [
  { ...QUIZ.sections[0], questions: [
    { ...QUIZ.sections[0].questions[0], bonnes_reponses: [1] },
    { ...QUIZ.sections[0].questions[1], bonnes_reponses: [0, 2] },
  ] },
  { ...QUIZ.sections[1], questions: [{ ...QUIZ.sections[1].questions[0], ordre: [2, 0, 1] }, QUIZ.sections[1].questions[1]] },
] }
const RESULTAT = {
  score: 12, total: 20, pourcentage: 60, palier: 'EN_COURS', palier_libelle: 'En cours d’acquisition',
  correction: {
    questionnaire: CORRIGE,
    reponses: { '0-0': 1, '0-1': [0], '1-0': [2, 0, 1], '1-1': 'Car' },
    points: { '0-0': { obtenus: 2, sur: 2 }, '0-1': { obtenus: 0, sur: 4 }, '1-0': { obtenus: 3, sur: 3 },
      '1-1': { a_corriger: true, sur: 5 } },
  },
}
const ENTETE = { organisme: 'Cap Compétences', formation: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05',
  nom: 'Quiz Excel' }
const DEJA = { ...ENTETE, quiz: true, deja_repondu: true, message: 'Vous avez déjà passé ce quiz le 05/12/2026.' }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function ouvrir({ lectures = [ok({ ...ENTETE, quiz: true, questionnaire: QUIZ, deja_repondu: false })], envoi } = {}) {
  let n = 0
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.includes('/reponses/') && options.method === 'POST') {
      return envoi || ok({ message: 'Merci', date_reception: '2026-12-05', resultat: RESULTAT }, 201)
    }
    if (url.includes('/reponses/')) return lectures[Math.min(n++, lectures.length - 1)]
    return ok(null, 401)
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/repondre/abc'] })} />)
  return fetchMock
}
const question = (texte) => screen.getAllByRole('group').find((g) => g.querySelector('legend').textContent.includes(texte))
const envoyer = () => fireEvent.click(screen.getByRole('button', { name: 'Envoyer mes réponses' }))
const postes = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST')
const elements = () => within(question('Dans l’ordre')).getAllByRole('listitem').map((l) => l.firstChild.textContent)

describe('Passer un quiz reçu par e-mail (SCRUM-277)', () => {
  it('CA1 + CA2 : quiz affiché, éléments remis dans l’ordre, puis score, palier et correction', async () => {
    const fetchMock = ouvrir()
    expect(await screen.findByRole('heading', { level: 1, name: 'Quiz Excel' })).toBeTruthy()
    expect(elements()).toEqual(['Deux', 'Trois', 'Un'])
    expect(screen.getByRole('button', { name: 'Monter « Deux »' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Monter « Un »' }))
    fireEvent.click(screen.getByRole('button', { name: 'Monter « Un »' }))
    fireEvent.click(screen.getByRole('button', { name: 'Descendre « Trois »' }))
    expect(elements()).toEqual(['Un', 'Deux', 'Trois'])
    fireEvent.click(within(question('Capitale')).getByRole('radio', { name: 'B' }))
    fireEvent.click(within(question('Lesquelles')).getByRole('checkbox', { name: 'A' }))
    fireEvent.change(within(question('Expliquez')).getByRole('textbox'), { target: { value: 'Car' } })
    envoyer()
    expect(await screen.findByText('12 / 20 · 60 %')).toBeTruthy()
    expect(JSON.parse(postes(fetchMock)[0][1].body)).toEqual({ reponses: { '0-0': 1, '0-1': [0], '1-0': [2, 0, 1], '1-1': 'Car' } })
    expect(screen.getByText('En cours d’acquisition').className).toContain('rq-palier-en-cours')
    const correction = screen.getByRole('region', { name: 'Correction' })
    expect(within(correction).getByText('0 / 4 pts')).toBeTruthy()
    expect(within(correction).getByText('2 / 2 pts')).toBeTruthy()
    expect(within(correction).getByText('Corrigée par le formateur')).toBeTruthy()
    expect(within(correction).getByText('Ordre attendu : Un → Deux → Trois')).toBeTruthy()
    expect(within(correction).getByText('Votre réponse : Car')).toBeTruthy()
    expect(within(correction).getAllByText(/bonne réponse/)).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'Envoyer mes réponses' })).toBeNull()
  })

  it('CA3 : question sans réponse -> signalée, rien n’est envoyé ; l’ordre affiché compte comme une réponse', async () => {
    const fetchMock = ouvrir()
    await screen.findByRole('heading', { level: 1 })
    fireEvent.click(within(question('Capitale')).getByRole('radio', { name: 'A' }))
    envoyer()
    expect((await screen.findByRole('alert')).textContent).toBe('Répondez aux questions obligatoires signalées.')
    expect(question('Lesquelles').getAttribute('aria-invalid')).toBe('true')
    expect(question('Dans l’ordre').getAttribute('aria-invalid')).toBeNull()
    expect(postes(fetchMock)).toHaveLength(0)
  })

  it('CA4 : lien rouvert -> « Vous avez déjà passé ce quiz… » et le résultat, sans les questions', async () => {
    const { correction, ...sansCorrection } = RESULTAT
    expect(correction).toBeTruthy()
    ouvrir({ lectures: [ok({ ...DEJA, resultat: { ...sansCorrection, score: 18, pourcentage: 90, palier: 'ACQUIS', palier_libelle: 'Acquis' } })] })
    expect(await screen.findByText('Vous avez déjà passé ce quiz le 05/12/2026.')).toBeTruthy()
    expect(screen.getByText('18 / 20 · 90 %')).toBeTruthy()
    expect(screen.getByText('Acquis').className).toContain('rq-palier-acquis')
    expect(screen.queryByRole('region', { name: 'Correction' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Envoyer mes réponses' })).toBeNull()
  })

  it('CA4 : déjà passé entre-temps (autre onglet) -> le résultat est relu', async () => {
    ouvrir({
      lectures: [ok({ ...ENTETE, quiz: true, questionnaire: QUIZ, deja_repondu: false }),
        ok({ ...DEJA, resultat: { ...RESULTAT, correction: undefined, palier: 'NON_ACQUIS', palier_libelle: 'Non acquis' } })],
      envoi: ok({ code: 'DEJA_REPONDU', detail: 'Vous avez déjà passé ce quiz le 05/12/2026.' }, 409),
    })
    await screen.findByRole('heading', { level: 1 })
    fireEvent.click(within(question('Capitale')).getByRole('radio', { name: 'A' }))
    fireEvent.click(within(question('Lesquelles')).getByRole('checkbox', { name: 'B' }))
    envoyer()
    expect(await screen.findByText('Non acquis')).toBeTruthy()
    expect(screen.getByText('Vous avez déjà passé ce quiz le 05/12/2026.')).toBeTruthy()
  })

  it('sans question notée automatiquement : correction par le formateur annoncée', async () => {
    ouvrir({ lectures: [ok({ ...DEJA, resultat: { score: 0, total: 0, pourcentage: null, palier: '', palier_libelle: '' } })] })
    expect(await screen.findByText('Vos réponses seront corrigées par le formateur.')).toBeTruthy()
  })
})

describe('Règles du quiz (SCRUM-277)', () => {
  const ordre = { type: 'ordre_note', options: ['X', 'Y', 'Z'] }
  it('déplacer un élément d’un cran, sans sortir de la liste', () => {
    expect(deplacer([0, 1, 2], 2, -1)).toEqual([0, 2, 1])
    expect(deplacer([0, 1, 2], 0, 1)).toEqual([1, 0, 2])
    expect(deplacer([0, 1, 2], 0, -1)).toEqual([0, 1, 2])
    expect(deplacer([0, 1, 2], 2, 1)).toEqual([0, 1, 2])
  })
  it('« Remettre dans l’ordre » a toujours une réponse : l’ordre affiché sans déplacement', () => {
    expect(estVide(ordre, undefined)).toBe(false)
    expect(reponsesAEnvoyer([{ questions: [ordre] }], {})).toEqual({ '0-0': [0, 1, 2] })
    expect(reponsesAEnvoyer([{ questions: [ordre] }], { '0-0': [2, 1, 0] })).toEqual({ '0-0': [2, 1, 0] })
  })
  it('score à la française', () => {
    expect(nombreFr(13.5)).toBe('13,5')
    expect(libelleScore({ score: 14, total: 20, pourcentage: 70 })).toBe('14 / 20 · 70 %')
    expect(libelleScore({ score: 0, total: 0, pourcentage: null })).toBe('')
  })
})
