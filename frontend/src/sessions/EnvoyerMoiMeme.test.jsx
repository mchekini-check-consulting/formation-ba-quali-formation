import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { aEnvoyer, messageEnvoye, questionEnvoyer } from './regleEnvoi'

// SCRUM-176 « Envoyer moi-même un envoi programmé » : POST /sessions/<id>/envois/<envoi>/envoyer simulé
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], entreprises: [],
  nombre_apprenants: 3, nombre_formateurs: 1, nombre_entreprises: 0, nombre_jours: 3,
}
const apprenants = (n) => Array.from({ length: n }, (_, i) => ({ categorie: 'APPRENANT', id: i + 1, nom: `A${i}`, email: 'a@b.fr' }))
// « Me le rappeler » du 07/12 à 10:00 ; « Automatique » du 02/12 à 09:00
const RAPPEL = { id: 1, date: '2026-12-07', heure: '10:00', mode: 'RAPPEL', statut: 'PROGRAMME', depart: null, motif_non_envoi: '',
  elements: [{ type: 'DOCUMENT', reference: 'ATTESTATION', nom: 'Attestation de fin de formation' }], destinataires: apprenants(3) }
const AUTO = { ...RAPPEL, id: 2, date: '2026-12-02', heure: '09:00', mode: 'AUTOMATIQUE',
  elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' }], destinataires: apprenants(1) }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })
const aujourdhui = (iso) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) })

describe('Règles « Envoyer » (SCRUM-176)', () => {
  it('« À envoyer » : « Me le rappeler » pas encore parti, à partir de sa date et son heure (Paris)', () => {
    expect(aEnvoyer(RAPPEL, '2026-12-07T09:59')).toBe(false)
    expect(aEnvoyer(RAPPEL, '2026-12-07T10:00')).toBe(true)
    expect(aEnvoyer(RAPPEL, '2026-12-09T08:00')).toBe(true)
    expect(aEnvoyer({ ...RAPPEL, statut: undefined }, '2026-12-09T08:00')).toBe(true)
    expect(aEnvoyer({ ...RAPPEL, statut: 'ENVOYE' }, '2026-12-09T08:00')).toBe(false)
    expect(aEnvoyer({ ...RAPPEL, statut: 'NON_ENVOYE' }, '2026-12-09T08:00')).toBe(false)
    expect(aEnvoyer({ ...RAPPEL, mode: 'AUTOMATIQUE' }, '2026-12-09T08:00')).toBe(false)
  })

  it('question de confirmation et message après l’envoi', () => {
    expect(questionEnvoyer(RAPPEL)).toBe('Envoyer maintenant à 3 destinataires ?')
    expect(questionEnvoyer(AUTO)).toBe('Envoyer maintenant à 1 destinataire ?')
    expect(messageEnvoye({ ...RAPPEL, statut: 'ENVOYE' })).toBe('"Attestation de fin de formation" envoyé à 3 destinataires.')
    expect(messageEnvoye({ ...AUTO, statut: 'ENVOYE', elements: [...AUTO.elements, ...RAPPEL.elements] }))
      .toBe('2 éléments envoyés à 1 destinataire.')
    expect(messageEnvoye({ ...AUTO, statut: 'NON_ENVOYE', motif_non_envoi: 'Serveur d’envoi des e-mails non configuré.' }))
      .toBe('Non envoyé : Serveur d’envoi des e-mails non configuré.')
  })
})

async function ouvrirOnglet(envois, reponseEnvoi) {
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    const m = url.match(/\/sessions\/5\/envois\/(\d+)\/envoyer$/)
    if (m && options.method === 'POST') return reponseEnvoi(Number(m[1]))
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois })
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
}
const parti = (envoi) => ok({ ...envoi, statut: 'ENVOYE', depart: { date: '2026-11-28', heure: '10:15' } })
const envois = () => fetch.mock.calls.filter(([u, o]) => u.endsWith('/envoyer') && o?.method === 'POST')
const ligne = async (date) => (await screen.findByText(new RegExp(`^${date}`), { selector: '.te-jour' })).closest('li')

describe('Envoyer moi-même un envoi programmé (SCRUM-176)', () => {
  beforeEach(() => { aujourdhui('2026-11-28T10:15:00+01:00') }) // avant la date des deux envois

  it('« Envoyer » sur chaque envoi pas encore parti, « Automatique » comme « Me le rappeler » ; pas de pastille avant la date', async () => {
    await ouvrirOnglet([RAPPEL, AUTO], () => ok({}))
    for (const date of ['07/12/2026', '02/12/2026']) {
      expect(within(await ligne(date)).getByRole('button', { name: `Envoyer l’envoi du ${date} à ${date === '07/12/2026' ? '10:00' : '09:00'}` })).toBeTruthy()
    }
    expect(screen.queryByText('À envoyer')).toBeNull()
  })

  it('critère 1 : « Me le rappeler » arrivé à sa date -> pastille orange « À envoyer », rien ne part', async () => {
    aujourdhui('2026-12-07T10:00:00+01:00')
    await ouvrirOnglet([RAPPEL, AUTO], () => ok({}))
    const rappel = await ligne('07/12/2026')
    expect(within(rappel).getByText('À envoyer').className).toBe('te-etat te-action') // XE6 : pastille grise, point orange
    expect(within(await ligne('02/12/2026')).queryByText('À envoyer')).toBeNull() // « Automatique » : pas de pastille
    expect(envois()).toHaveLength(0)
  })

  it('critère 3 : « Envoyer » puis « Annuler » -> rien ne part', async () => {
    await ouvrirOnglet([RAPPEL], () => parti(RAPPEL))
    fireEvent.click(within(await ligne('07/12/2026')).getByRole('button', { name: /^Envoyer l’envoi/ }))
    const confirmation = screen.getByRole('dialog', { name: 'Envoyer maintenant à 3 destinataires ?' })
    expect(within(confirmation).getByText('Attestation de fin de formation · prévu le 07/12/2026 à 10:00')).toBeTruthy()
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(envois()).toHaveLength(0)
    expect(within(await ligne('07/12/2026')).getByRole('button', { name: /^Envoyer l’envoi/ })).toBeTruthy()
  })

  it('critères 2, 4 et 5 : « Envoyer » confirmé -> parti tout de suite, « Envoyé le … », plus de stylo, corbeille ni « Envoyer »', async () => {
    await ouvrirOnglet([AUTO], () => parti(AUTO))
    fireEvent.click(within(await ligne('02/12/2026')).getByRole('button', { name: /^Envoyer l’envoi/ }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Envoyer maintenant à 1 destinataire ?' }))
      .getByRole('button', { name: 'Envoyer' }))
    expect(await screen.findByRole('button', { name: 'Envoyé le 28/11/2026 à 10 h 15' })).toBeTruthy() // ⓘ de la pastille « Envoyé »
    expect(envois()[0][0]).toMatch(/\/sessions\/5\/envois\/2\/envoyer$/)
    expect(screen.getByRole('status').textContent).toContain('"Convocation" envoyé à 1 destinataire.')
    const envoye = await ligne('02/12/2026')
    for (const nom of [/^Envoyer l’envoi/, /^Modifier l’envoi/, /^Supprimer l’envoi/]) {
      expect(within(envoye).queryByRole('button', { name: nom })).toBeNull()
    }
  })

  it('critère 5 : envoi déjà parti à son chargement -> pas de bouton « Envoyer »', async () => {
    await ouvrirOnglet([{ ...AUTO, statut: 'ENVOYE', depart: { date: '2026-12-02', heure: '09:00' } }], () => ok({}))
    expect(within(await ligne('02/12/2026')).queryByRole('button', { name: /^Envoyer l’envoi/ })).toBeNull()
  })

  it('décisions BA : « Non envoyé » peut être réessayé ; échec -> « Non envoyé : <raison> » sur la frise et en message', async () => {
    const motif = 'Adresse e-mail du centre non renseignée dans Paramètres.'
    await ouvrirOnglet([{ ...AUTO, statut: 'NON_ENVOYE', motif_non_envoi: 'Le serveur d’e-mails n’a pas accepté l’envoi.' }],
      () => ok({ ...AUTO, statut: 'NON_ENVOYE', motif_non_envoi: motif }))
    fireEvent.click(within(await ligne('02/12/2026')).getByRole('button', { name: /^Envoyer l’envoi/ }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Envoyer' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(`Non envoyé : ${motif}`))
    const echoue = await ligne('02/12/2026')
    expect(within(echoue).getByText('Non envoyé', { selector: '.te-etat' })).toBeTruthy()
    expect(within(echoue).getByText(motif)).toBeTruthy()
  })

  it('refus du serveur (déjà parti entre-temps) : son message s’affiche', async () => {
    await ouvrirOnglet([AUTO], () => ok({ code: 'ENVOI_DEJA_PARTI', detail: 'Cet envoi est déjà parti : il ne peut plus être modifié ni supprimé.' }, 409))
    fireEvent.click(within(await ligne('02/12/2026')).getByRole('button', { name: /^Envoyer l’envoi/ }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Envoyer' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Cet envoi est déjà parti'))
  })

  it('envoi programmé avant les règles convention / contrat : même message de blocage, rien ne part, envoi inchangé', async () => {
    const message = 'La convention et le contrat de formation ne concernent pas les formateurs. Retirez Nadia Haddad des '
      + 'destinataires ou retirez ce document.'
    await ouvrirOnglet([AUTO], () => ok({ code: 'DOCUMENT_FORMATEUR', detail: message }, 400))
    fireEvent.click(within(await ligne('02/12/2026')).getByRole('button', { name: /^Envoyer l’envoi/ }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Envoyer' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(message))
    const toujours = await ligne('02/12/2026')
    expect(within(toujours).getByRole('button', { name: /^Envoyer l’envoi/ })).toBeTruthy()
    expect(within(toujours).queryByText(/Envoyé le|Non envoyé/)).toBeNull()
  })
})
