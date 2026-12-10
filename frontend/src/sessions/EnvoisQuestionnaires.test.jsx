import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { MESSAGE_RETIRES } from './regleQuestionnaires'

// Demande de la BA : frise « Envois programmés » de l'onglet Questionnaires, même principe que l'onglet Documents,
// limitée aux questionnaires (backend simulé)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], entreprises: [],
  nombre_apprenants: 2, nombre_formateurs: 1, nombre_entreprises: 0, nombre_jours: 3,
}
const SOPHIE = { categorie: 'APPRENANT', id: 11, nom: 'Sophie Leroy', email: 'sophie@exemple.fr' }
// Programmé depuis l'onglet Documents : un document et un questionnaire
const MIXTE = {
  id: 1, date: '2026-12-02', heure: '09:00', mode: 'AUTOMATIQUE', statut: 'PROGRAMME', destinataires: [SOPHIE],
  elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' },
    { type: 'QUESTIONNAIRE', reference: 'origine-SAT', nom: 'Satisfaction à chaud' }],
}
const FROID = { ...MIXTE, id: 3, date: '2026-12-07', heure: '10:00', mode: 'RAPPEL',
  elements: [{ type: 'QUESTIONNAIRE', reference: 'origine-FROID', nom: 'Évaluation à froid' }] }
const DOCUMENTS = { ...MIXTE, id: 2, date: '2026-12-06', elements: [{ type: 'DOCUMENT', reference: 'PROGRAMME', nom: 'Programme de la formation' }] }
const NOMS = { CONVOCATION: 'Convocation', 'origine-SAT': 'Satisfaction à chaud', 'origine-FROID': 'Évaluation à froid' }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function ouvrirOnglet() {
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/organisme/emails/etat/')) return ok({ adresse_renseignee: true, gestionnaire: true })
    if (url.endsWith('/sessions/5/questionnaires/')) return ok({ lignes: [], reponses: 0, total: 0 })
    if (url.endsWith('/sessions/5/envois/1/') && options.method === 'PUT') {
      const corps = JSON.parse(options.body)
      return ok({ ...MIXTE, ...corps, elements: corps.elements.map((e) => ({ ...e, nom: NOMS[e.reference] })), destinataires: [SOPHIE] })
    }
    if (url.includes('/sessions/5/envois/') && options.method === 'DELETE') return { ok: true, status: 204, json: async () => { throw new Error('vide') } }
    if (url.endsWith('/sessions/5/envois/3/envoyer')) return ok({ ...FROID, statut: 'ENVOYE', depart: { date: '2026-11-20', heure: '10:00' } })
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: [MIXTE, DOCUMENTS, FROID] })
    if (url.endsWith('/modeles/')) return ok({ modeles: [{ type: 'CONVOCATION', nom: 'Convocation' }] })
    if (url.includes('/formulaires/?type=QUESTIONNAIRE')) {
      return ok({ formulaires: [{ id: 'origine-SAT', nom: 'Satisfaction à chaud' }, { id: 'origine-FROID', nom: 'Évaluation à froid' }] })
    }
    if (url.endsWith('/sessions/5/entreprises/')) return ok({ entreprises: [] })
    if (url.endsWith('/sessions/5/apprenants/')) return ok({ apprenants: [{ id: 11, prenom: 'Sophie', nom: 'Leroy', email: 'sophie@exemple.fr' }] })
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [] })
    if (url.includes('/elements/')) return ok({ type: 'QUESTIONNAIRE', nom: 'Satisfaction à chaud', importe: false, formulaire: null })
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Questionnaires' }))
  return screen.findByRole('region', { name: /Envois programmés/ })
}
const appels = (methode) => fetch.mock.calls.filter(([, o]) => o?.method === methode)

describe('Frise des envois de l’onglet Questionnaires', () => {
  it('envois qui contiennent un questionnaire (aussi depuis l’onglet Documents), réduits à leurs questionnaires', async () => {
    const frise = await ouvrirOnglet()
    expect(within(frise).getByRole('heading', { name: 'Envois programmés · 2 envois' })).toBeTruthy()
    expect(within(frise).getAllByRole('button', { name: /Satisfaction à chaud|Évaluation à froid|Convocation|Programme/ })
      .map((b) => b.textContent)).toEqual(['Satisfaction à chaud', 'Évaluation à froid'])
    expect(within(frise).getAllByRole('button', { name: /^Modifier l’envoi du/ })).toHaveLength(2)
    expect(within(frise).getAllByRole('button', { name: /^Supprimer l’envoi du/ })).toHaveLength(2)
  })

  it('le nom d’un questionnaire ouvre sa lecture (numéro dans l’envoi complet)', async () => {
    const frise = await ouvrirOnglet()
    fireEvent.click(within(frise).getByRole('button', { name: 'Satisfaction à chaud' }))
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => u.endsWith('/sessions/5/envois/1/elements/2/'))).toBe(true))
  })

  it('corbeille sur un envoi de questionnaires seulement : « Supprimer cet envoi ? » -> supprimé', async () => {
    const frise = await ouvrirOnglet()
    fireEvent.click(within(frise).getByRole('button', { name: 'Supprimer l’envoi du 07/12/2026 à 10:00' }))
    const question = screen.getByRole('dialog', { name: 'Supprimer cet envoi ?' })
    fireEvent.click(within(question).getByRole('button', { name: 'Supprimer' }))
    expect(await screen.findByText('Envoi supprimé.')).toBeTruthy()
    expect(appels('DELETE')[0][0]).toMatch(/\/sessions\/5\/envois\/3\/$/)
    expect(screen.getByRole('heading', { name: 'Envois programmés · 1 envoi' })).toBeTruthy()
  })

  it('corbeille sur un envoi qui contient aussi des documents : seuls les questionnaires sont retirés', async () => {
    const frise = await ouvrirOnglet()
    fireEvent.click(within(frise).getByRole('button', { name: 'Supprimer l’envoi du 02/12/2026 à 09:00' }))
    const question = screen.getByRole('dialog', { name: 'Retirer les questionnaires de cet envoi ?' })
    expect(within(question).getByText('Satisfaction à chaud · les documents (Convocation) restent programmés le 02/12/2026 à 09:00')).toBeTruthy()
    fireEvent.click(within(question).getByRole('button', { name: 'Retirer' }))
    expect(await screen.findByText(MESSAGE_RETIRES)).toBeTruthy()
    expect(appels('DELETE')).toHaveLength(0)
    expect(JSON.parse(appels('PUT')[0][1].body).elements).toEqual([{ type: 'DOCUMENT', reference: 'CONVOCATION' }])
    expect(screen.getByRole('heading', { name: 'Envois programmés · 1 envoi' })).toBeTruthy()
  })

  it('stylo : « Modifier l’envoi » avec ses questionnaires seulement ; les documents sont gardés à l’enregistrement', async () => {
    const frise = await ouvrirOnglet()
    fireEvent.click(within(frise).getByRole('button', { name: 'Modifier l’envoi du 02/12/2026 à 09:00' }))
    const panneau = await screen.findByRole('dialog', { name: 'Modifier l’envoi' })
    await within(panneau).findByRole('heading', { name: /Quoi/ })
    expect(within(panneau).getByRole('note').textContent)
      .toBe('Cet envoi contient aussi : Convocation. La date, le mode et les destinataires s’appliquent aussi à ces documents.')
    const choisis = within(panneau).getByRole('list', { name: 'Documents et questionnaires choisis' })
    expect(within(choisis).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Satisfaction à chaudQuestionnaire'])
    fireEvent.click(within(panneau).getByRole('button', { name: '+ Ajouter un autre questionnaire' }))
    fireEvent.change(within(panneau).getByRole('searchbox', { name: 'Rechercher un questionnaire' }), { target: { value: 'froid' } })
    fireEvent.click(within(panneau).getByRole('button', { name: /^Évaluation à froid/ }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Modifier l’envoi' })).toBeNull())
    expect(JSON.parse(appels('PUT')[0][1].body).elements).toEqual([{ type: 'DOCUMENT', reference: 'CONVOCATION' },
      { type: 'QUESTIONNAIRE', reference: 'origine-SAT' }, { type: 'QUESTIONNAIRE', reference: 'origine-FROID' }])
    expect(screen.getByText('2 éléments modifiés, programmés le 02/12/2026 à 09:00 (envoi automatique).')).toBeTruthy()
  })

  it('« Envoyer » d’un envoi mixte : la confirmation cite les documents qui partiront aussi', async () => {
    const frise = await ouvrirOnglet()
    fireEvent.click(within(frise).getByRole('button', { name: 'Envoyer l’envoi du 02/12/2026 à 09:00' }))
    const question = screen.getByRole('dialog', { name: 'Envoyer maintenant à 1 destinataire ?' })
    expect(within(question).getByText('Satisfaction à chaud · prévu le 02/12/2026 à 09:00. Cet envoi contient aussi : Convocation.')).toBeTruthy()
    fireEvent.click(within(question).getByRole('button', { name: 'Annuler' }))
    expect(appels('POST')).toHaveLength(0)
  })

  it('stylo d’un envoi de questionnaires seulement : pas de mention de documents', async () => {
    const frise = await ouvrirOnglet()
    fireEvent.click(within(frise).getByRole('button', { name: 'Modifier l’envoi du 07/12/2026 à 10:00' }))
    const panneau = await screen.findByRole('dialog', { name: 'Modifier l’envoi' })
    expect(within(panneau).queryByRole('note')).toBeNull()
  })

  it('« Envoyer » : confirmation, puis l’envoi part (plus de stylo ni de corbeille)', async () => {
    const frise = await ouvrirOnglet()
    fireEvent.click(within(frise).getByRole('button', { name: 'Envoyer l’envoi du 07/12/2026 à 10:00' }))
    const question = screen.getByRole('dialog', { name: 'Envoyer maintenant à 1 destinataire ?' })
    fireEvent.click(within(question).getByRole('button', { name: 'Envoyer' }))
    expect(await screen.findByText('"Évaluation à froid" envoyé à 1 destinataire.')).toBeTruthy()
    expect(within(frise).getAllByRole('button', { name: /^Modifier l’envoi du/ })).toHaveLength(1)
  })
})
