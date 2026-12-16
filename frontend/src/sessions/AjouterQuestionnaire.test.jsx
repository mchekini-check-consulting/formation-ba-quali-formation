import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { MESSAGE_ADRESSE_GESTIONNAIRE } from './regleEnvoi'

// Complément SCRUM-172 : « + Ajouter un questionnaire » de l'onglet Questionnaires ouvre le panneau « Ajouter un envoi »
// de la SCRUM-170, orienté questionnaires ; backend simulé
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], entreprises: [],
  nombre_apprenants: 1, nombre_formateurs: 1, nombre_entreprises: 0, nombre_jours: 3,
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

function simulerBackend({ etat = { adresse_renseignee: true, gestionnaire: true }, envois = [] } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/organisme/emails/etat/')) return ok(etat)
    if (url.endsWith('/modeles/')) return ok({ modeles: [{ type: 'CONVOCATION', nom: 'Convocation' }] })
    if (url.includes('/formulaires/?type=QUESTIONNAIRE')) {
      return ok({ formulaires: [{ id: 'origine-SATISFACTION', nom: 'Satisfaction à chaud' }, { id: 'origine-FROID', nom: 'Évaluation à froid' }] })
    }
    if (url.endsWith('/sessions/5/entreprises/')) return ok({ entreprises: [] })
    if (url.endsWith('/sessions/5/apprenants/')) {
      return ok({ nombre_places: 8, apprenants: [{ id: 11, prenom: 'Sophie', nom: 'Leroy', email: 'sophie@exemple.fr' }] })
    }
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad', email: 'nadia@exemple.fr' }] })
    if (url.endsWith('/sessions/5/envois/') && options.method === 'POST') {
      const corps = JSON.parse(options.body)
      const envoi = { id: 9, statut: 'PROGRAMME', ...corps, elements: corps.elements.map((e) => ({ ...e, nom: 'Satisfaction à chaud' })) }
      envois.push(envoi)
      return ok(envoi, 201)
    }
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: [...envois] })
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function ouvrirOnglet(options) {
  const fetchMock = simulerBackend(options)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Questionnaires' }))
  await screen.findByText('Aucun envoi n’est prévu pour cette session') // SCRUM-169 : session sans aucun envoi
  return fetchMock
}
async function ouvrirPanneau() {
  fireEvent.click(screen.getByRole('button', { name: '+ Ajouter un questionnaire' }))
  const panneau = await screen.findByRole('dialog', { name: 'Ajouter un envoi' })
  await within(panneau).findByRole('heading', { name: /Quoi/ })
  return panneau
}
const envoisPostes = () => fetch.mock.calls.filter(([u, o]) => u.endsWith('/envois/') && o?.method === 'POST')

describe('« + Ajouter un questionnaire » (complément SCRUM-172)', () => {
  it('ouvre le même panneau « Ajouter un envoi », étape « Quoi » orientée questionnaires, sans « Importer un document »', async () => {
    await ouvrirOnglet()
    const panneau = await ouvrirPanneau()
    expect(within(panneau).getByText('Excel avancé · du 03/12/2026 au 05/12/2026')).toBeTruthy()
    expect(within(panneau).queryByRole('button', { name: 'Importer un document' })).toBeNull()
    expect(within(panneau).getByRole('button', { name: 'Choisir dans mes modèles' })).toBeTruthy()
    // La recherche ne propose que des questionnaires : « convoc » ne trouve rien
    const recherche = within(panneau).getByRole('searchbox', { name: 'Rechercher un questionnaire' })
    fireEvent.change(recherche, { target: { value: 'convoc' } })
    expect(within(panneau).getByText('Aucun questionnaire ne correspond.')).toBeTruthy()
    fireEvent.change(recherche, { target: { value: 'a' } })
    const liste = within(panneau).getByRole('list', { name: 'Questionnaires de la Bibliothèque' })
    expect(within(liste).getAllByRole('button').map((b) => b.textContent))
      .toEqual(['Satisfaction à chaudQuestionnaire', 'Évaluation à froidQuestionnaire'])
    fireEvent.click(within(liste).getByRole('button', { name: /^Satisfaction/ }))
    expect(within(panneau).getByRole('button', { name: '+ Ajouter un autre questionnaire' })).toBeTruthy()
  })

  it('« Choisir dans mes modèles » : seulement l’onglet Questionnaires, aucun document ne peut être choisi', async () => {
    await ouvrirOnglet()
    const panneau = await ouvrirPanneau()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Choisir dans mes modèles' }))
    const fenetre = screen.getByRole('dialog', { name: 'Choisir dans mes modèles' })
    // SCRUM-284 (maquette 284_4) : seulement la rubrique Questionnaires des modèles communs
    expect(within(fenetre).getByText('Onglet Questionnaires · questionnaires uniquement')).toBeTruthy()
    expect(within(fenetre).queryByRole('button', { name: /^Documents types/ })).toBeNull()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Questionnaires, 2 questionnaires' }))
    expect(within(fenetre).queryByText('Convocation')).toBeNull()
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: /Satisfaction/ }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ajouter à l’envoi (1)' }))
    expect(within(await within(panneau).findByRole('list', { name: 'Documents et questionnaires choisis' })).getAllByRole('listitem')
      .map((l) => l.textContent)).toEqual(['Satisfaction à chaudQuestionnaire'])
  })

  it('mêmes contrôles : étape incomplète -> rien n’est enregistré', async () => {
    await ouvrirOnglet()
    const panneau = await ouvrirPanneau()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    expect(await within(panneau).findByText('Complétez les 4 étapes avant de programmer l’envoi.')).toBeTruthy()
    expect(envoisPostes()).toHaveLength(0)
  })

  it('« Programmer » : confirmation, l’envoi entre dans la frise de l’onglet, pas dans l’onglet Documents (SCRUM-284)', async () => {
    await ouvrirOnglet()
    const panneau = await ouvrirPanneau()
    fireEvent.change(within(panneau).getByRole('searchbox', { name: 'Rechercher un questionnaire' }), { target: { value: 'satis' } })
    fireEvent.click(within(panneau).getByRole('button', { name: /^Satisfaction/ }))
    fireEvent.click(within(panneau).getByRole('checkbox', { name: 'Apprenants 1' }))
    fireEvent.click(within(within(panneau).getByRole('list', { name: 'Apprenants' })).getAllByRole('checkbox')[0])
    fireEvent.click(within(panneau).getByRole('button', { name: /^1er jour/ }))
    fireEvent.click(within(panneau).getByRole('radio', { name: 'Automatique' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ajouter un envoi' })).toBeNull())
    expect(JSON.parse(envoisPostes()[0][1].body)).toEqual({
      elements: [{ type: 'QUESTIONNAIRE', reference: 'origine-SATISFACTION' }],
      destinataires: [{ categorie: 'APPRENANT', id: 11 }], date: '2026-12-03', heure: '09:00', mode: 'AUTOMATIQUE',
    })
    expect(screen.getByText('"Satisfaction à chaud" programmé le 03/12/2026 à 09:00 (envoi automatique).')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: /Envois programmés/ })).getByRole('button', { name: 'Satisfaction à chaud' })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Documents' }))
    // aucun document : même encart qu'une session sans envoi
    expect(await screen.findByText('Aucun document envoyé ni programmé pour cette session.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Aucun envoi n’est prévu pour cette session' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Choisir le plan d’envoi' })).toBeTruthy()
  })

  it('adresse e-mail du centre non renseignée : même message que l’onglet Documents', async () => {
    await ouvrirOnglet({ etat: { adresse_renseignee: false, gestionnaire: true } })
    expect(await screen.findByText(MESSAGE_ADRESSE_GESTIONNAIRE)).toBeTruthy()
  })
})
