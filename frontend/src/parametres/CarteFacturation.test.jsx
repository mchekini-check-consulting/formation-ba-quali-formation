import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { erreursFacturation, ibanValide } from './serviceFacturation'

// SCRUM-299 « Paramètres de facturation » : rubrique « Facturation » de la page Paramètres ; GET et PUT
// /organisme/facturation/ simulés
const PARAMETRES = {
  forme_juridique: 'SAS', capital_social: '10 000', rcs: 'Lyon 123 456 789', tva_intracommunautaire: 'FR12123456789',
  iban: 'FR7630006000011234567890189', bic: 'BNPAFRPP', exonere_tva: true, affichage_montants: 'TTC',
  delai_paiement: '30', indemnite_recouvrement: '40', penalites_retard: '3 fois le taux d’intérêt légal',
  regime_tva: '', complet: true, siren: '123456789',
}
const VIDES = { ...PARAMETRES, forme_juridique: '', capital_social: '', rcs: '', tva_intracommunautaire: '', iban: '', bic: '', complet: false }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ parametres = PARAMETRES, enregistrement = null, lecture = null } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr', role: 'GESTIONNAIRE', organisme: { id: 1 } })
    if (url.endsWith('/organisme/facturation/') && options.method === 'PUT') {
      return enregistrement ? enregistrement(JSON.parse(options.body)) : ok({ ...parametres, ...JSON.parse(options.body) })
    }
    if (url.endsWith('/organisme/facturation/')) return lecture || ok(parametres)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function afficher(options) {
  const fetchMock = simulerBackend(options)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres/facturation'] })} />)
  const carte = await screen.findByRole('region', { name: 'Facturation' })
  await within(carte).findByLabelText(/^IBAN/)
  return { carte, fetchMock }
}
const appelsPut = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'PUT')
const corpsPut = (fetchMock) => JSON.parse(appelsPut(fetchMock).at(-1)[1].body)
const saisir = (carte, libelle, valeur) => fireEvent.change(within(carte).getByLabelText(libelle), { target: { value: valeur } })
const enregistrer = (carte) => fireEvent.click(within(carte).getByRole('button', { name: 'Enregistrer' }))

describe('Paramètres : facturation (SCRUM-299)', () => {
  it('la rubrique affiche les valeurs lues, dans l’ordre du prototype', async () => {
    const { carte } = await afficher()
    expect(screen.getByRole('navigation', { name: 'Fil d’Ariane' }).textContent).toBe('← Paramètres›Facturation')
    expect(within(carte).getByText('Identité légale, banque, TVA et valeurs par défaut de vos factures.')).toBeTruthy()
    expect(within(carte).getByText(/Saisies une seule fois, ces informations sont reprises sur toutes les factures\./)).toBeTruthy()
    expect(within(carte).getAllByRole('heading', { level: 3 }).map((h) => h.textContent))
      .toEqual(['Export comptable', 'Identité légale', 'Banque', 'TVA', 'Valeurs par défaut']) // SCRUM-302 : export en haut
    expect(within(carte).getByRole('group', { name: 'Affichage des montants' })).toBeTruthy()
    expect(within(carte).getByLabelText('Forme juridique').value).toBe('SAS')
    expect([...within(carte).getByLabelText('Forme juridique').options].map((o) => o.textContent))
      .toEqual(['—', 'SARL', 'SAS', 'SASU', 'EURL', 'EI', 'Association', 'Autre'])
    expect(within(carte).getByLabelText('Capital social').value).toBe('10 000')
    expect(within(carte).getByLabelText(/^RCS \(ville \+ n°\)/).placeholder).toBe('ex. Lyon 123 456 789')
    expect(within(carte).getByLabelText('N° de TVA intracommunautaire').placeholder).toBe('ex. FR12 123456789')
    expect(within(carte).getByLabelText(/^IBAN/).value).toBe('FR7630006000011234567890189')
    expect(within(carte).getByLabelText(/^BIC/).placeholder).toBe('8 ou 11 caractères')
    expect(within(carte).getByLabelText(/^Exonéré de TVA \(formation professionnelle continue/).checked).toBe(true)
    expect(within(carte).getByText('Coché : TVA 0 % et mention d’exonération. Décoché : TVA 20 %.')).toBeTruthy()
    expect(within(carte).getByRole('radio', { name: /En TTC \(par défaut\)/ }).checked).toBe(true)
    expect(within(carte).getByText(/« En attente de paiement » et « Encaissé » restent toujours en TTC/)).toBeTruthy()
    expect([...within(carte).getByLabelText('Délai de paiement').options].map((o) => o.textContent))
      .toEqual(['30 jours', '45 jours', 'À réception'])
    expect(within(carte).getByLabelText('Indemnité de recouvrement').value).toBe('40')
    expect(within(carte).getByText('Clients professionnels uniquement')).toBeTruthy()
    expect(within(carte).getByLabelText('Pénalités de retard').value).toBe('3 fois le taux d’intérêt légal')
    expect(within(carte).getByText(/Visible par le gestionnaire uniquement\. L’IBAN n’apparaît jamais dans les journaux\./)).toBeTruthy()
  })

  it('RCS vide, IBAN invalide, BIC trop court : champs signalés avec leur message, aucun envoi', async () => {
    const { carte, fetchMock } = await afficher({ parametres: VIDES })
    saisir(carte, /^IBAN/, 'FR76 3000 6000 0112 3456 7890 188')
    saisir(carte, /^BIC/, 'BNPA')
    saisir(carte, 'N° de TVA intracommunautaire', 'FR12')
    saisir(carte, 'Indemnité de recouvrement', '-3')
    enregistrer(carte)
    expect(await within(carte).findByText('Indiquez le RCS.')).toBeTruthy()
    expect(within(carte).getByText('IBAN invalide : vérifiez les chiffres.')).toBeTruthy()
    expect(within(carte).getByText('Le BIC a 8 ou 11 caractères.')).toBeTruthy()
    expect(within(carte).getByText('Format attendu : FR + 2 caractères + 9 chiffres.')).toBeTruthy()
    expect(within(carte).getByText('Indiquez un montant positif ou nul.')).toBeTruthy()
    const iban = within(carte).getByLabelText(/^IBAN/)
    expect(iban.getAttribute('aria-invalid')).toBe('true')
    expect(iban.getAttribute('aria-describedby')).toBe('fac-iban-err')
    expect(within(carte).getByText('Indiquez le RCS.').className).toBe('par-err')
    expect(appelsPut(fetchMock)).toHaveLength(0)
    saisir(carte, /^IBAN/, '')
    expect(iban.getAttribute('aria-invalid')).toBeNull() // l'erreur disparaît dès qu'on corrige
    enregistrer(carte)
    expect(await within(carte).findByText('Indiquez l’IBAN.')).toBeTruthy()
  })

  it('enregistrement réussi : le toast s’affiche ; le choix HT est enregistré', async () => {
    const { carte, fetchMock } = await afficher()
    fireEvent.click(within(carte).getByRole('radio', { name: /En HT/ }))
    expect(within(carte).getByRole('radio', { name: /En HT/ }).closest('label').className).toContain('on')
    fireEvent.click(within(carte).getByLabelText(/^Exonéré de TVA/))
    fireEvent.change(within(carte).getByLabelText('Délai de paiement'), { target: { value: 'RECEPTION' } })
    saisir(carte, 'Indemnité de recouvrement', '40,50')
    enregistrer(carte)
    expect(await screen.findByText('Paramètres de facturation enregistrés')).toBeTruthy()
    expect(corpsPut(fetchMock)).toMatchObject({ affichage_montants: 'HT', exonere_tva: false, delai_paiement: 'RECEPTION',
      indemnite_recouvrement: '40,50', iban: 'FR7630006000011234567890189' })
  })

  it('erreurs renvoyées par le serveur : affichées sous les champs ; erreur générale sinon', async () => {
    const { carte } = await afficher({
      enregistrement: () => ok({ code: 'IBAN_INVALIDE', detail: 'x', erreurs: [{ champ: 'iban', message: 'IBAN refusé par le serveur.' }] }, 400),
    })
    enregistrer(carte)
    expect(await within(carte).findByText('IBAN refusé par le serveur.')).toBeTruthy()
    cleanup()
    const autre = await afficher({ enregistrement: () => ok({ code: 'RESERVE_GESTIONNAIRE', detail: 'Seul le gestionnaire du centre peut modifier ces paramètres.' }, 403) })
    enregistrer(autre.carte)
    expect((await within(autre.carte).findByRole('alert')).textContent).toBe('Seul le gestionnaire du centre peut modifier ces paramètres.')
  })

  it('« Annuler » remet les valeurs enregistrées et efface les erreurs', async () => {
    const { carte } = await afficher()
    saisir(carte, 'Capital social', '5 000')
    saisir(carte, /^RCS/, '')
    enregistrer(carte)
    await within(carte).findByText('Indiquez le RCS.')
    fireEvent.click(within(carte).getByRole('button', { name: 'Annuler' }))
    expect(within(carte).getByLabelText('Capital social').value).toBe('10 000')
    expect(within(carte).getByLabelText(/^RCS/).value).toBe('Lyon 123 456 789')
    expect(within(carte).queryByText('Indiquez le RCS.')).toBeNull()
  })

  it('lecture impossible : message clair', async () => {
    simulerBackend({ lecture: ok({}, 500) })
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres/facturation'] })} />)
    expect((await screen.findByRole('alert')).textContent).toBe('Les paramètres de facturation n’ont pas pu être lus. Réessayez.')
  })

  it('serveur injoignable : message clair', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr', role: 'GESTIONNAIRE' })
      throw new TypeError('réseau')
    }))
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres/facturation'] })} />)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Le serveur ne répond pas : vérifiez que le backend est lancé.'))
  })

  it('contrôles côté écran : mêmes règles que le serveur', () => {
    expect(ibanValide('FR76 3000 6000 0112 3456 7890 189')).toBe(true)
    expect(ibanValide('fr7630006000011234567890189')).toBe(true)
    expect(ibanValide('FR76 3000 6000 0112 3456 7890 188')).toBe(false)
    expect(ibanValide('FR76')).toBe(false)
    const base = { rcs: 'Lyon 1', iban: 'FR7630006000011234567890189', bic: 'bnpa frpp xxx', tva_intracommunautaire: 'fr 12 123 456 789',
      indemnite_recouvrement: '0' }
    expect(erreursFacturation(base)).toEqual({})
    expect(erreursFacturation({ ...base, indemnite_recouvrement: ' ' })).toEqual({ indemnite_recouvrement: 'Indiquez un montant positif ou nul.' })
    expect(erreursFacturation({ ...base, indemnite_recouvrement: 'abc' })).toHaveProperty('indemnite_recouvrement')
    expect(erreursFacturation({ ...base, bic: '' })).toEqual({ bic: 'Indiquez le BIC.' })
  })

  it('style : encadré d’information de la charte, deux cartes cliquables pour HT / TTC', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const css = readFileSync(resolve(process.cwd(), 'src/parametres/parametres.css'), 'utf-8')
    expect(css).toContain('.fac-info{margin:0;padding:10px 14px;border:1px solid var(--brand-line);border-radius:12px;background:var(--brand-soft)')
    expect(css).toContain('.fac-choix{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))')
  })
})
