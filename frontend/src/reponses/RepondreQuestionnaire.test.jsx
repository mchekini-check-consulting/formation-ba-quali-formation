import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { LiensReponse } from '../sessions/LiensReponse'
import { dateFr, estVide, questionsManquantes, reponsesAEnvoyer } from './reglesReponse'
import { adressePageReponse } from './serviceReponses'

// SCRUM-204 « Répondre à un questionnaire reçu par e-mail » : page publique /repondre/<lien> ; GET et POST
// /reponses/<lien>/ simulés
const QUESTIONNAIRE = {
  nom: 'Satisfaction à chaud',
  introduction: 'Merci d’avoir suivi « Excel avancé ».',
  sections: [
    { titre: '1. Avant', questions: [
      { texte: 'Satisfaction', type: 'echelle_1_5', options: [], obligatoire: true },
      { texte: 'Ancienneté', type: 'choix_unique', options: ['Moins d’1 an', 'Plus'], obligatoire: true },
      { texte: 'Motifs', type: 'choix_multiple', options: ['A', 'B', 'C'], obligatoire: false },
    ] },
    { titre: '2. Après', questions: [
      { texte: 'Recommanderiez-vous ?', type: 'oui_non_precision', options: ['Pourquoi ?'], obligatoire: true },
      { texte: 'Note', type: 'note_0_10', options: [], obligatoire: false },
      { texte: 'Objectifs', type: 'auto_evaluation_objectifs', options: ['1', '2', '3', '4'], obligatoire: true,
        objectifs: ['Tableau croisé', 'Rapport'] },
      { texte: 'Âge', type: 'nombre', options: [], obligatoire: false },
      { texte: 'Commentaire', type: 'texte_long', options: [], obligatoire: false },
      { texte: 'Présent ?', type: 'oui_non', options: [], obligatoire: false },
    ] },
  ],
}
const ENTETE = { organisme: 'Cap Compétences', formation: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05',
  nom: 'Satisfaction à chaud' }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function simuler({ lecture = ok({ ...ENTETE, questionnaire: QUESTIONNAIRE, deja_repondu: false }), envoi } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.includes('/reponses/') && options.method === 'POST') {
      return envoi ? envoi(JSON.parse(options.body)) : ok({ message: 'Merci', date_reception: '2026-12-05' }, 201)
    }
    if (url.includes('/reponses/')) return typeof lecture === 'function' ? lecture() : lecture
    return ok(null, 401)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function ouvrir(options, lien = 'abc:123') {
  const fetchMock = simuler(options)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/repondre/${lien}`] })} />)
  return fetchMock
}
const question = (texte) => screen.getAllByRole('group').find((g) => g.querySelector('legend').textContent.includes(texte))
const envoyer = () => fireEvent.click(screen.getByRole('button', { name: 'Envoyer mes réponses' }))
const postes = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST')

function repondreAuxObligatoires() {
  fireEvent.click(within(question('Satisfaction')).getByRole('radio', { name: '4' }))
  fireEvent.click(within(question('Ancienneté')).getByRole('radio', { name: 'Plus' }))
  fireEvent.click(within(question('Recommanderiez')).getByRole('radio', { name: 'Oui' }))
  fireEvent.change(within(question('Recommanderiez')).getByRole('textbox', { name: 'Pourquoi ?' }), { target: { value: 'Utile' } })
  fireEvent.click(screen.getByRole('radio', { name: 'Tableau croisé : 4' }))
  fireEvent.click(screen.getByRole('radio', { name: 'Rapport : 3' }))
}

describe('Page de réponse à un questionnaire (SCRUM-204)', () => {
  it('CA1 : le lien ouvre le questionnaire sans connexion : organisme, titre, formation et dates, questions', async () => {
    const fetchMock = await ouvrir()
    expect(await screen.findByRole('heading', { level: 1, name: 'Satisfaction à chaud' })).toBeTruthy()
    expect(screen.getByText('Cap Compétences')).toBeTruthy()
    expect(screen.getByText('Excel avancé · du 03/12/2026 au 05/12/2026')).toBeTruthy()
    expect(screen.getByText('Merci d’avoir suivi « Excel avancé ».')).toBeTruthy()
    expect(screen.getAllByRole('group')).toHaveLength(9)
    expect(screen.queryByRole('navigation')).toBeNull() // pas de menu de l'application
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/reponses\/abc%3A123\/$/)
  })

  it('CA2 : réponses complètes -> « Merci, vos réponses ont bien été enregistrées. »', async () => {
    const fetchMock = await ouvrir()
    await screen.findByRole('heading', { level: 1 })
    repondreAuxObligatoires()
    fireEvent.click(within(question('Motifs')).getByRole('checkbox', { name: 'C' }))
    fireEvent.click(within(question('Motifs')).getByRole('checkbox', { name: 'A' }))
    fireEvent.click(within(question('Motifs')).getByRole('checkbox', { name: 'C' }))
    fireEvent.change(within(question('Commentaire')).getByRole('textbox'), { target: { value: 'Bien' } })
    fireEvent.change(within(question('Âge')).getByRole('textbox'), { target: { value: '42' } })
    fireEvent.click(within(question('Présent')).getByRole('radio', { name: 'Non' }))
    fireEvent.click(within(question('Note')).getByRole('radio', { name: '9' }))
    envoyer()
    expect((await screen.findByRole('status')).textContent).toBe('Merci, vos réponses ont bien été enregistrées.')
    expect(screen.queryByRole('button', { name: 'Envoyer mes réponses' })).toBeNull()
    expect(JSON.parse(postes(fetchMock)[0][1].body)).toEqual({ reponses: {
      '0-0': 4, '0-1': 1, '0-2': [0], '1-0': { reponse: 'OUI', precision: 'Utile' }, '1-1': 9, '1-2': [3, 2],
      '1-3': '42', '1-4': 'Bien', '1-5': { reponse: 'NON' } } })
  })

  it('CA3 : question obligatoire vide -> signalée, rien n’est envoyé', async () => {
    const fetchMock = await ouvrir()
    await screen.findByRole('heading', { level: 1 })
    fireEvent.click(within(question('Satisfaction')).getByRole('radio', { name: '2' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Tableau croisé : 1' })) // un seul objectif sur deux
    envoyer()
    expect((await screen.findByRole('alert')).textContent).toBe('Répondez aux questions obligatoires signalées.')
    expect(postes(fetchMock)).toHaveLength(0)
    for (const texte of ['Ancienneté', 'Recommanderiez', 'Objectifs']) {
      expect(question(texte).getAttribute('aria-invalid')).toBe('true')
      expect(within(question(texte)).getByText('Cette question est obligatoire.')).toBeTruthy()
    }
    expect(question('Satisfaction').getAttribute('aria-invalid')).toBeNull()
    // Répondre retire le signalement
    fireEvent.click(within(question('Ancienneté')).getByRole('radio', { name: 'Moins d’1 an' }))
    expect(question('Ancienneté').getAttribute('aria-invalid')).toBeNull()
  })

  it('le serveur signale des questions obligatoires : elles sont marquées', async () => {
    const envoi = () => ok({ code: 'QUESTIONS_OBLIGATOIRES', detail: 'Répondez aux questions obligatoires signalées.',
      questions: ['0-1'] }, 400)
    await ouvrir({ envoi })
    await screen.findByRole('heading', { level: 1 })
    repondreAuxObligatoires()
    envoyer()
    await waitFor(() => expect(question('Ancienneté').getAttribute('aria-invalid')).toBe('true'))
    expect(screen.getByRole('alert').textContent).toBe('Répondez aux questions obligatoires signalées.')
  })

  it('CA4 : lien rouvert après réponse -> « Vous avez déjà répondu… », aucune question', async () => {
    await ouvrir({ lecture: ok({ ...ENTETE, deja_repondu: true, date_reception: '2026-12-05',
      message: 'Vous avez déjà répondu à ce questionnaire le 05/12/2026.' }) })
    expect((await screen.findByRole('status')).textContent).toBe('Vous avez déjà répondu à ce questionnaire le 05/12/2026.')
    expect(screen.queryByRole('group')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Envoyer mes réponses' })).toBeNull()
  })

  it('CA4 : réponse déjà enregistrée entre-temps (409) -> message « déjà répondu »', async () => {
    await ouvrir({ envoi: () => ok({ code: 'DEJA_REPONDU', detail: 'Vous avez déjà répondu à ce questionnaire le 05/12/2026.' }, 409) })
    await screen.findByRole('heading', { level: 1 })
    repondreAuxObligatoires()
    envoyer()
    expect((await screen.findByRole('status')).textContent).toMatch(/déjà répondu/)
  })

  it('CA5 : lien modifié ou inconnu -> « Ce lien n’est pas valide. », aucun questionnaire', async () => {
    await ouvrir({ lecture: ok({ code: 'LIEN_INVALIDE', detail: 'Ce lien n’est pas valide.' }, 404) })
    expect((await screen.findByRole('alert')).textContent).toBe('Ce lien n’est pas valide.')
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  })

  it('serveur injoignable : message compréhensible ; erreur à l’envoi : affichée, réponses gardées', async () => {
    await ouvrir({ lecture: () => Promise.reject(new Error('réseau')) })
    expect((await screen.findByRole('alert')).textContent).toMatch(/Le serveur ne répond pas/)
    cleanup()
    await ouvrir({ envoi: () => ok({ code: 'ERREUR', detail: 'Une erreur est survenue.' }, 500) })
    await screen.findByRole('heading', { level: 1 })
    repondreAuxObligatoires()
    envoyer()
    expect((await screen.findByRole('alert')).textContent).toBe('Une erreur est survenue.')
    expect(within(question('Ancienneté')).getByRole('radio', { name: 'Plus' }).checked).toBe(true)
  })
})

describe('règles de la page de réponse', () => {
  const sections = QUESTIONNAIRE.sections
  it('réponses vides et questions manquantes', () => {
    const objectifs = sections[1].questions[2]
    expect(estVide(objectifs, [1])).toBe(true)
    expect(estVide(objectifs, [1, null])).toBe(true)
    expect(estVide(objectifs, [1, 0])).toBe(false)
    expect(estVide({ type: 'oui_non' }, { precision: 'x' })).toBe(true)
    expect(estVide({ type: 'texte_court' }, '  ')).toBe(true)
    expect(estVide({ type: 'echelle_1_5' }, 0)).toBe(false)
    expect(questionsManquantes(sections, {})).toEqual(['0-0', '0-1', '1-0', '1-2'])
  })

  it('réponses à envoyer : vides retirées, auto-évaluation partielle complétée de null', () => {
    expect(reponsesAEnvoyer(sections, { '0-2': [], '1-4': ' ', '1-2': [undefined, 2], '0-0': 3 }))
      .toEqual({ '0-0': 3, '1-2': [null, 2] })
    expect(reponsesAEnvoyer(sections, { '1-2': [null, null] })).toEqual({})
  })

  it('dates et adresse de la page', () => {
    expect(dateFr('2026-12-05')).toBe('05/12/2026')
    expect(dateFr('')).toBe('')
    expect(adressePageReponse('abc:1', 'https://frontend.exemple.fr')).toBe('https://frontend.exemple.fr/repondre/abc%3A1')
  })
})

describe('« Copier le lien » (onglet Documents)', () => {
  const LIENS = [{ destinataire: 'Sophie Leroy', categorie: 'APPRENANT', lien: 'l1', repondu: true },
    { destinataire: 'Nadia Haddad', categorie: 'FORMATEUR', lien: 'l2', repondu: false }]

  it('un lien par destinataire, « A répondu », copie de l’adresse de la page', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    render(<LiensReponse liens={LIENS} />)
    const lignes = screen.getAllByRole('listitem')
    expect(lignes.map((l) => l.textContent)).toEqual(['Sophie LeroyApprenantA réponduCopier le lien', 'Nadia HaddadFormateurCopier le lien'])
    fireEvent.click(within(lignes[1]).getByRole('button', { name: 'Copier le lien' }))
    expect(await within(lignes[1]).findByRole('button', { name: 'Lien copié' })).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/repondre/l2`)
  })

  it('copie impossible : message', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => { throw new Error('refus') }) } })
    render(<LiensReponse liens={LIENS} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Copier le lien' })[0])
    expect((await screen.findByRole('alert')).textContent).toBe('Le lien n’a pas pu être copié. Réessayez.')
  })
})
