import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../components/Toast'
import { OngletFacturation } from './OngletFacturation'

// SCRUM-290 « Envoyer une facture par e-mail » : bandeau de l'onglet, menu ⋯, « Envoi impossible pour le moment » et
// fenêtre d'envoi ; GET /sessions/5/facturation/, /factures/7/, /factures/7/envoi/ et POST /factures/7/envoyer/ simulés
const facture = (id, etat, extra = {}) => ({
  id, numero: null, type_client: 'ENTREPRISE', client_nom: 'Atelier Durand SARL', salaries: ['Léa Martin', 'Paul Durand'],
  montant_ht: '2100.00', montant_ttc: '2100.00', reste_ttc: '2100.00', etat, date_envoi: null, date_echeance: null,
  date_dernier_paiement: null, date_relance: null, ...extra,
})
const onglet = (factures, emargement = true) => ({
  affichage_montants: 'TTC', exonere_tva: true, session_annulee: false, emargement_cloture: emargement,
  a_facturer: { montant_ht: '0.00', montant_ttc: '0.00', nombre_apprenants: 0 },
  en_attente: { montant_ttc: '0.00', montant_retard_ttc: '0.00' }, encaisse: { montant_ttc: '0.00', pourcentage: null }, factures,
})
const PREP = {
  blocages: [], numero_prevu: 'FAC-2026-0001', a: 'compta@durand.fr',
  objet: 'Facture FAC-2026-0001 · Formation DevOps · 2 salariés', message: 'Bonjour,\n\nVeuillez trouver ci-joint la facture.',
  pieces_jointes: [
    { type: 'FACTURE', nom: 'Facture FAC-2026-0001.pdf', obligatoire: true },
    { type: 'CERTIFICAT', apprenant: 11, nom: 'Certificat de réalisation · Léa Martin.pdf' },
    { type: 'CERTIFICAT', apprenant: 12, nom: 'Certificat de réalisation · Paul Durand.pdf' },
    { type: 'FEUILLES', nom: 'Feuilles d’émargement.pdf', nombre: 4 },
  ],
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function simuler({ prep = PREP, envoi = () => ok({ numero: 'FAC-2026-0001', date_echeance: '2027-01-23' }), emargement = true } = {}) {
  let envoyee = false
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/factures/7/envoi/')) return ok(prep)
    if (url.endsWith('/factures/7/envoyer/')) {
      const reponse = envoi(JSON.parse(options.body))
      envoyee = reponse.ok
      return reponse
    }
    if (url.endsWith('/factures/7/')) return ok({ ...facture(7, 'CREEE'), statut: 'CREEE', total_tva: '0.00', lignes: [], apercu_html: '<p>FACTURE</p>' })
    return ok(onglet([envoyee ? facture(7, 'ENVOYEE', { numero: 'FAC-2026-0001', date_echeance: '2027-01-23' }) : facture(7, 'CREEE')], emargement))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

// Onglet dans un routeur (les boutons « Aller à… » naviguent), avec les toasts
async function ouvrirOnglet(options) {
  const fetchMock = simuler(options)
  const router = createMemoryRouter([
    { path: '/sessions/5', element: <ToastProvider><OngletFacturation session={{ id: 5 }} /></ToastProvider> },
    { path: '/parametres/facturation', element: <p>Page des paramètres de facturation</p> },
  ], { initialEntries: ['/sessions/5'] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('button', { name: /^Créée : ouvrir la facture/ })
  return { fetchMock, router }
}
const ouvrirMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Autres actions pour la facture de Atelier Durand SARL' }))
async function fenetreEnvoi() {
  ouvrirMenu()
  fireEvent.click(screen.getByRole('menuitem', { name: '✉ Envoyer par e-mail' }))
  return screen.findByRole('dialog', { name: 'Envoyer la facture par e-mail' })
}

describe('envoyer une facture par e-mail (SCRUM-290)', () => {
  it('bandeau orange tant que l’émargement n’est pas clôturé (et qu’il y a une facture)', async () => {
    await ouvrirOnglet({ emargement: false })
    const bandeau = screen.getByRole('status')
    expect(bandeau.textContent).toBe('⚠ L’émargement de la session n’est pas clôturé. Vous pouvez créer les factures, mais pas les '
      + 'envoyer tant que les heures ne sont pas définitives.')
    expect(bandeau.querySelector('b').textContent).toBe('L’émargement de la session n’est pas clôturé.')
    cleanup()
    await ouvrirOnglet()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('« Envoi impossible » : émargement : « Aller à l’onglet Émargement » ouvre l’onglet de la session', async () => {
    const { router } = await ouvrirOnglet({ prep: { ...PREP, blocages: ['EMARGEMENT'] } })
    ouvrirMenu()
    expect(screen.getByRole('button', { name: 'Autres actions pour la facture de Atelier Durand SARL' }).getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('menuitem', { name: '✉ Envoyer par e-mail' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Envoi impossible pour le moment' })
    expect(within(fenetre).getByText(/L’émargement de la session n’est pas encore clôturé : les heures réalisées ne sont pas définitives\./)).toBeTruthy()
    expect(within(fenetre).getAllByRole('button').map((b) => b.textContent)).toEqual(['Fermer', 'Aller à l’onglet Émargement'])
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Aller à l’onglet Émargement' }))
    await waitFor(() => expect(router.state.location.state).toEqual({ onglet: 'emargement' }))
    expect(router.state.location.pathname).toBe('/sessions/5')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('« Envoi impossible » : paramètres : « Compléter les paramètres » ; les deux blocages l’un sous l’autre ; Fermer', async () => {
    const { router } = await ouvrirOnglet({ prep: { ...PREP, blocages: ['PARAMETRES', 'EMARGEMENT'] } })
    ouvrirMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '✉ Envoyer par e-mail' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Envoi impossible pour le moment' })
    expect([...fenetre.querySelectorAll('.fa-blocage')].map((p) => p.textContent.slice(0, 20))).toEqual(['Complétez les Paramè', 'L’émargement de la s'])
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    ouvrirMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '✉ Envoyer par e-mail' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Compléter les paramètres' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/parametres/facturation'))
  })

  it('fenêtre d’envoi pré-remplie ; la facture ne se décoche pas ; un certificat décoché n’est pas envoyé ; toast et ligne « Envoyée »', async () => {
    const { fetchMock } = await ouvrirOnglet()
    const fenetre = await fenetreEnvoi()
    expect(within(fenetre).getByLabelText('À').value).toBe('compta@durand.fr')
    expect(within(fenetre).getByLabelText('Objet').value).toBe(PREP.objet)
    expect(within(fenetre).getByLabelText('Message').value).toBe(PREP.message)
    const pieces = within(fenetre).getAllByRole('checkbox')
    expect(pieces.map((c) => [c.closest('label').textContent, c.checked, c.disabled])).toEqual([
      ['Facture FAC-2026-0001.pdf', true, true], ['Certificat de réalisation · Léa Martin.pdf', true, false],
      ['Certificat de réalisation · Paul Durand.pdf', true, false], ['Feuilles d’émargement.pdf (4 demi-journées)', true, false]])
    fireEvent.click(pieces[2])
    fireEvent.change(within(fenetre).getByLabelText('Objet'), { target: { value: 'Votre facture' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: '✉ Envoyer' }))
    expect(await screen.findByText('Facture FAC-2026-0001 envoyée par e-mail à Atelier Durand SARL')).toBeTruthy()
    const corps = JSON.parse(fetchMock.mock.calls.find(([u]) => u.endsWith('/envoyer/'))[1].body)
    expect(corps).toEqual({ a: 'compta@durand.fr', objet: 'Votre facture', message: PREP.message, numero_prevu: 'FAC-2026-0001',
      certificats: [11], feuilles: true })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByText('Envoyée')).toBeTruthy()
  })

  it('erreur 502 : message dans la fenêtre, qui reste ouverte ; adresse refusée : message sous « À »', async () => {
    const echec = () => ok({ code: 'ENVOI_IMPOSSIBLE', detail: 'L’e-mail n’a pas pu partir. Réessayez dans quelques minutes.' }, 502)
    await ouvrirOnglet({ envoi: echec })
    const fenetre = await fenetreEnvoi()
    fireEvent.click(within(fenetre).getByRole('button', { name: '✉ Envoyer' }))
    expect((await within(fenetre).findByRole('alert')).textContent).toBe('L’e-mail n’a pas pu partir. Réessayez dans quelques minutes.')
    expect(screen.getByRole('dialog', { name: 'Envoyer la facture par e-mail' })).toBeTruthy()
    expect(within(fenetre).getByRole('button', { name: '✉ Envoyer' }).disabled).toBe(false)
    cleanup()
    await ouvrirOnglet({ envoi: () => ok({ code: 'EMAIL_INVALIDE', detail: 'x', erreurs: [{ champ: 'a', message: 'Indiquez une adresse e-mail valide.' }] }, 400) })
    const deux = await fenetreEnvoi()
    fireEvent.click(within(deux).getByRole('button', { name: '✉ Envoyer' }))
    expect(await within(deux).findByText('Indiquez une adresse e-mail valide.')).toBeTruthy()
    expect(within(deux).getByLabelText('À').getAttribute('aria-describedby')).toBe('fa-envoi-a-aide')
  })

  it('« À » vide : message orange et « Envoyer » désactivé ; Annuler ferme', async () => {
    await ouvrirOnglet({ prep: { ...PREP, a: '', pieces_jointes: PREP.pieces_jointes.slice(0, 2) } })
    const fenetre = await fenetreEnvoi()
    expect(within(fenetre).getByText('Indiquez l’adresse e-mail du client.')).toBeTruthy()
    expect(within(fenetre).getByRole('button', { name: '✉ Envoyer' }).disabled).toBe(true)
    fireEvent.change(within(fenetre).getByLabelText('À'), { target: { value: 'x@y.fr' } })
    expect(within(fenetre).queryByText('Indiquez l’adresse e-mail du client.')).toBeNull()
    fireEvent.change(within(fenetre).getByLabelText('À'), { target: { value: ' ' } })
    expect(within(fenetre).getByText('Indiquez l’adresse e-mail du client.')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('fenêtre de la facture « Créée » : « ✉ Envoyer par e-mail » ouvre la fenêtre d’envoi ; menu fermé par Échap ou clic dehors', async () => {
    await ouvrirOnglet()
    ouvrirMenu()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    ouvrirMenu()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Créée : ouvrir la facture/ }))
    const fenetre = await screen.findByRole('dialog')
    fireEvent.click(within(fenetre).getByRole('button', { name: '✉ Envoyer par e-mail' }))
    expect(await screen.findByRole('dialog', { name: 'Envoyer la facture par e-mail' })).toBeTruthy()
  })

  it('préparation impossible : message', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (url.endsWith('/envoi/')
      ? ok({ code: 'FACTURE_DEJA_ENVOYEE', detail: 'Cette facture a déjà été envoyée : rechargez la page.' }, 409)
      : ok(onglet([facture(7, 'CREEE')])))))
    render(<ToastProvider><OngletFacturation session={{ id: 5 }} /></ToastProvider>)
    await screen.findByRole('button', { name: /^Créée : ouvrir la facture/ })
    ouvrirMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '✉ Envoyer par e-mail' }))
    expect(await screen.findByText(/Cette facture a déjà été envoyée/)).toBeTruthy()
  })
})
