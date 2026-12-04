import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { etatDestinataire, etatEnvoi, messageEnvoye } from './regleEnvoi'

// SCRUM-208 « Être averti d'un échec d'envoi et renvoyer » : pastille « Envoyé · 1 échec », fenêtre « Destinataires »
// (tous, échecs d'abord), « Corriger l'adresse », « Renvoyer ». Backend simulé (règles d'envoi et d'échec, autre centre :
// test_echecs_envoi.py)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [], nombre_apprenants: 3, nombre_formateurs: 0,
  nombre_entreprises: 0, nombre_jours: 3,
}
const personne = (id, nom) => ({ categorie: 'APPRENANT', id, nom, email: 'x@b.fr' })
const envoi = (echecs) => ({
  id: 1, date: '2026-12-02', heure: '09:00', mode: 'AUTOMATIQUE', statut: 'ENVOYE', depart: { date: '2026-12-02', heure: '09:00' },
  motif_non_envoi: '', echecs, elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' }],
  destinataires: [personne(11, 'Sophie Leroy'), personne(12, 'Paul Durand'), personne(13, 'Thomas Petit')],
})
const ligne = (id, nom, d) => ({
  id, categorie: 'APPRENANT', nom, interlocuteur: '', etat: 'ENVOYE', email: `${nom.split(' ')[0].toLowerCase()}@exemple.fr`,
  envoye: { date: '2026-12-02', heure: '09:00' }, motif: '', documents: [{ numero: 1, nom: 'Convocation', importe: false }],
  questionnaires: [], ...d,
})
const echecPaul = { etat: 'ECHEC', envoye: null, documents: [], motif: 'Adresse introuvable' }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

let etat
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-04T10:00:00+01:00') })
  etat = { echecs: 1, paul: { ...echecPaul }, corrections: [], renvois: 0, refusRenvoi: null, refusCorrection: null }
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: [envoi(etat.echecs)] })
    if (url.endsWith('/sessions/5/envois/1/destinataires/')) {
      return ok({ envoi: { id: 1, date: '2026-12-02', heure: '09:00', statut: 'ENVOYE', motif_non_envoi: '' },
        destinataires: [ligne(101, 'Sophie Leroy'), ligne(102, 'Paul Durand', etat.paul), ligne(103, 'Thomas Petit')] })
    }
    if (url.endsWith('/destinataires/102/email') && options?.method === 'PUT') {
      if (etat.refusCorrection) return ok({ code: 'EMAIL_INVALIDE', detail: etat.refusCorrection }, 400)
      const { email } = JSON.parse(options.body)
      etat.corrections.push(email)
      etat.paul = { ...etat.paul, email }
      return ok({ id: 102, email })
    }
    if (url.endsWith('/envois/1/renvoyer')) {
      etat.renvois += 1
      if (etat.refusRenvoi) return ok({ code: 'RENVOI_IMPOSSIBLE', detail: etat.refusRenvoi }, 400)
      if (etat.corrections.length) { etat.echecs = 0; etat.paul = { etat: 'ENVOYE' } }
      return ok(envoi(etat.echecs))
    }
    return ok([])
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function ouvrirFrise() {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  return screen.findByRole('region', { name: /Envois programmés/ })
}
async function ouvrirEchecs() {
  const frise = await ouvrirFrise()
  fireEvent.click(within(frise).getByRole('button', { name: 'Envoyé le 02/12 à 09 h 00 · 1 échec' }))
  return screen.findByRole('dialog', { name: 'Destinataires' })
}
const noms = (f) => within(f).getAllByText(/^(Sophie Leroy|Paul Durand|Thomas Petit)$/, { selector: 'b' }).map((b) => b.textContent)
const lignePaul = (f) => within(f).getByText('Paul Durand', { selector: 'b' }).closest('li')

describe('Règles des échecs (SCRUM-208)', () => {
  it('pastille, état d’un destinataire et message après « Envoyer »', () => {
    const e = envoi(2)
    expect(etatEnvoi(e)).toEqual({ parti: true, echecs: 2, texte: 'Envoyé le 02/12 à 09 h 00 · 2 échecs' })
    expect(etatEnvoi(envoi(0))).toEqual({ parti: true, texte: 'Envoyé le 02/12 à 09 h 00' })
    expect(etatDestinataire({ etat: 'ECHEC', motif: 'Boîte pleine' }, { motif_non_envoi: '' })).toBe('Échec : Boîte pleine')
    expect(messageEnvoye(e)).toBe('"Convocation" envoyé à 1 destinataire · 2 échecs : voir les destinataires.')
    expect(messageEnvoye(envoi(1))).toBe('"Convocation" envoyé à 2 destinataires · 1 échec : voir les destinataires.')
  })
})

describe('Échec d’envoi (SCRUM-208)', () => {
  it('critères 1 et 2 : pastille orange, clic -> tous les destinataires, l’échec en premier avec son adresse et le motif', async () => {
    const f = await ouvrirEchecs()
    expect(within(f).getByText('Tous les destinataires · Convocation · 02/12/2026 à 09:00')).toBeTruthy()
    expect(noms(f)).toEqual(['Paul Durand', 'Sophie Leroy', 'Thomas Petit'])
    expect(lignePaul(f).querySelector('.fdd-etat').textContent).toBe('Échec : Adresse introuvable · paul@exemple.fr')
    expect(within(f).getByText('1 échec d’envoi')).toBeTruthy()
    expect(within(lignePaul(f)).queryByRole('button', { name: 'Convocation' })).toBeNull()
  })

  it('critère 3 : corriger l’adresse puis renvoyer -> la pastille redevient « Envoyé »', async () => {
    const f = await ouvrirEchecs()
    fireEvent.click(within(lignePaul(f)).getByRole('button', { name: 'Corriger l’adresse' }))
    const champ = within(f).getByLabelText('Nouvelle adresse e-mail de Paul Durand')
    expect(champ.value).toBe('paul@exemple.fr')
    fireEvent.change(champ, { target: { value: 'paul.durand@exemple.fr' } })
    fireEvent.click(within(f).getByRole('button', { name: 'Enregistrer' }))
    expect(await within(f).findByText('Adresse enregistrée sur la fiche. Cliquez sur « Renvoyer ».')).toBeTruthy()
    await waitFor(() => expect(lignePaul(f).querySelector('.fdd-etat').textContent).toContain('paul.durand@exemple.fr'))
    expect(etat.corrections).toEqual(['paul.durand@exemple.fr'])
    fireEvent.click(within(f).getByRole('button', { name: 'Renvoyer' }))
    expect(await within(f).findByText('Renvoyé : tous les destinataires ont reçu l’e-mail.')).toBeTruthy()
    await waitFor(() => expect(within(f).queryByRole('button', { name: 'Renvoyer' })).toBeNull())
    fireEvent.click(within(f).getByRole('button', { name: 'Fermer' }))
    const frise = screen.getByRole('region', { name: /Envois programmés/ })
    expect(within(frise).getByText('Envoyé le 02/12 à 09 h 00')).toBeTruthy()
    expect(within(frise).queryByText(/échec/)).toBeNull()
  })

  it('critère 4 : renvoyer sans corriger -> nouvel échec, la pastille reste orange', async () => {
    const f = await ouvrirEchecs()
    fireEvent.click(within(f).getByRole('button', { name: 'Renvoyer' }))
    expect(await within(f).findByText('Renvoyé : 1 échec restant.')).toBeTruthy()
    expect(etat.renvois).toBe(1)
    fireEvent.click(within(f).getByRole('button', { name: 'Fermer' }))
    expect(screen.getByRole('button', { name: 'Envoyé le 02/12 à 09 h 00 · 1 échec' })).toBeTruthy()
  })

  it('refus : adresse invalide, renvoi impossible ; « Annuler » referme le champ', async () => {
    etat.refusCorrection = 'Saisissez une adresse e-mail valide.'
    etat.refusRenvoi = 'Adresse e-mail du centre non renseignée dans Paramètres.'
    const f = await ouvrirEchecs()
    fireEvent.click(within(lignePaul(f)).getByRole('button', { name: 'Corriger l’adresse' }))
    fireEvent.click(within(f).getByRole('button', { name: 'Enregistrer' }))
    expect(await within(f).findByRole('alert')).toHaveProperty('textContent', 'Saisissez une adresse e-mail valide.')
    fireEvent.click(within(f).getByRole('button', { name: 'Annuler' }))
    expect(within(f).queryByLabelText('Nouvelle adresse e-mail de Paul Durand')).toBeNull()
    fireEvent.click(within(f).getByRole('button', { name: 'Renvoyer' }))
    expect(await within(f).findByText('Adresse e-mail du centre non renseignée dans Paramètres.')).toBeTruthy()
  })

  it('critère 5 : « Aucune adresse e-mail » ; un groupe de la frise ouvre seulement ses destinataires, avec « Renvoyer »', async () => {
    etat.paul = { ...echecPaul, email: '', motif: 'Aucune adresse e-mail' }
    const frise = await ouvrirFrise()
    fireEvent.click(within(frise).getByRole('button', { name: 'Apprenants (3)' }))
    const f = await screen.findByRole('dialog', { name: 'Destinataires' })
    expect(noms(f)).toEqual(['Sophie Leroy', 'Paul Durand', 'Thomas Petit'])
    expect(lignePaul(f).querySelector('.fdd-etat').textContent).toBe('Échec : Aucune adresse e-mail')
    fireEvent.click(within(lignePaul(f)).getByRole('button', { name: 'Corriger l’adresse' }))
    expect(within(f).getByLabelText('Nouvelle adresse e-mail de Paul Durand').value).toBe('')
    expect(within(f).getByRole('button', { name: 'Renvoyer' })).toBeTruthy()
  })
})
