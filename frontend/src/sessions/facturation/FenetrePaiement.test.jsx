import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../components/Toast'
import { OngletFacturation } from './OngletFacturation'
import { aujourdhuiIso, echeancePassee, messagePaiement, peutEtreRelancee } from './serviceFacturationSession'

// SCRUM-292 « Encaisser un paiement et suivre les retards » : fenêtre « Enregistrer un paiement », relance, historique des
// paiements dans la fenêtre de la facture ; API simulée (état des factures tenu à jour par les paiements simulés)
const facture = (id, etat, extra = {}) => ({
  id, numero: `FAC-2026-000${id}`, type_client: 'ENTREPRISE', client_nom: 'Atelier Durand SARL', salaries: ['Léa Martin'],
  montant_ht: '1000.00', montant_ttc: '1000.00', reste_ttc: '1000.00', etat, date_envoi: '2026-11-01', date_echeance: '2026-12-01',
  date_dernier_paiement: null, date_relance: null, ...extra,
})
const onglet = (factures) => ({
  affichage_montants: 'TTC', exonere_tva: true, session_annulee: false, emargement_cloture: true,
  a_facturer: { montant_ht: '0.00', montant_ttc: '0.00', nombre_apprenants: 0 },
  en_attente: { montant_ttc: '0.00', montant_retard_ttc: '0.00' }, encaisse: { montant_ttc: '0.00', pourcentage: null }, factures,
})
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

// `depart` : la facture 7 au départ ; chaque paiement simulé fait baisser le reste (comme le serveur)
function simuler({ depart = facture(7, 'ENVOYEE', { date_echeance: '2099-01-01' }), paiementRefuse = null, relance = () => ok({ date_relance: '2026-12-24' }) } = {}) {
  let f = { ...depart }
  let paiements = []
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/factures/7/paiements/')) {
      if (paiementRefuse) return paiementRefuse
      const corps = JSON.parse(options.body)
      const reste = (Number(f.reste_ttc) - Number(corps.montant)).toFixed(2)
      paiements = [...paiements, { date: corps.date, moyen: corps.moyen, moyen_libelle: 'Virement', montant: Number(corps.montant).toFixed(2), reference: corps.reference }]
      f = { ...f, reste_ttc: reste, etat: Number(reste) === 0 ? 'PAYEE' : 'PAYEE_PARTIE' }
      return ok({ reste_ttc: reste, etat: f.etat }, 201)
    }
    if (url.endsWith('/factures/7/relancer/')) return relance()
    if (url.endsWith('/factures/7/')) return ok({ ...f, statut: 'ENVOYEE', total_tva: '0.00', lignes: [], paiements, apercu_html: '<p>FACTURE</p>' })
    return ok(onglet([f]))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function ouvrirOnglet(options) {
  const fetchMock = simuler(options)
  render(<ToastProvider><OngletFacturation session={{ id: 5 }} /></ToastProvider>)
  await screen.findByRole('row', { name: /Atelier Durand SARL/ })
  return fetchMock
}
const fenetrePaiement = () => screen.findByRole('dialog', { name: 'Enregistrer un paiement' })
const montant = (fenetre) => within(fenetre).getByLabelText('Montant reçu')

describe('encaisser un paiement et relancer (SCRUM-292)', () => {
  it('« € Encaisser » : fenêtre pré-remplie avec le reste ; facture soldée ; toast et ligne « Payée »', async () => {
    const fetchMock = await ouvrirOnglet()
    fireEvent.click(screen.getByRole('button', { name: 'Encaisser la facture de Atelier Durand SARL' }))
    const fenetre = await fenetrePaiement()
    expect(fenetre.querySelector('.fa-total').textContent).toBe('Facture FAC-2026-0007 · Atelier Durand SARLTotal 1 000,00 €Reste à payer1 000,00 €')
    expect(montant(fenetre).value).toBe('1000.00')
    expect(within(fenetre).getByLabelText('Date du paiement').value).toBe(aujourdhuiIso())
    expect([...within(fenetre).getByLabelText('Moyen de paiement').options].map((o) => o.textContent))
      .toEqual(['Virement', 'Chèque', 'Carte bancaire', 'CPF (Caisse des Dépôts)', 'France Travail', 'OPCO', 'Espèces'])
    expect(within(fenetre).getByLabelText(/^Référence/).placeholder).toBe('ex. n° de virement')
    const message = fenetre.querySelector('.fa-message-paiement')
    expect([message.textContent, message.getAttribute('aria-live')]).toEqual(['✓ La facture sera soldée.', 'polite'])
    fireEvent.change(within(fenetre).getByLabelText(/^Référence/), { target: { value: ' VIR-1 ' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Paiement de 1 000,00 € enregistré · facture soldée')).toBeTruthy()
    expect(JSON.parse(fetchMock.mock.calls.find(([u]) => u.endsWith('/paiements/'))[1].body))
      .toEqual({ montant: '1000', date: aujourdhuiIso(), moyen: 'VIREMENT', reference: 'VIR-1' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByRole('button', { name: 'Payée : ouvrir la facture de Atelier Durand SARL' })).toBeTruthy()
  })

  it('les 3 messages selon le montant ; « Enregistrer » désactivé si trop élevé ou vide ; « Retour »', async () => {
    await ouvrirOnglet()
    fireEvent.click(screen.getByRole('button', { name: 'Encaisser la facture de Atelier Durand SARL' }))
    const fenetre = await fenetrePaiement()
    const message = () => fenetre.querySelector('.fa-message-paiement')
    const enregistrer = () => within(fenetre).getByRole('button', { name: 'Enregistrer' })
    fireEvent.change(montant(fenetre), { target: { value: '400' } })
    expect(message().textContent).toBe('ℹ Paiement partiel : il restera 600,00 € à payer. La facture passera en « Payée en partie ».')
    expect(message().className).toContain('info')
    expect(enregistrer().disabled).toBe(false)
    fireEvent.change(montant(fenetre), { target: { value: '1000,01' } })
    expect(message().textContent).toBe('⚠ Le montant dépasse le reste à payer (1 000,00 €).')
    expect(enregistrer().disabled).toBe(true)
    fireEvent.change(montant(fenetre), { target: { value: '' } })
    expect(enregistrer().disabled).toBe(true)
    fireEvent.change(montant(fenetre), { target: { value: '0' } })
    expect(enregistrer().disabled).toBe(true)
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Retour' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('paiement partiel puis « € Encaisser le reste » : toasts, « déjà reçu », liste à jour', async () => {
    await ouvrirOnglet()
    fireEvent.click(screen.getByRole('button', { name: 'Encaisser la facture de Atelier Durand SARL' }))
    let fenetre = await fenetrePaiement()
    fireEvent.change(montant(fenetre), { target: { value: '400' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Paiement de 400,00 € enregistré · reste 600,00 €')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Encaisser le reste de la facture de Atelier Durand SARL' }))
    fenetre = await fenetrePaiement()
    expect(fenetre.querySelector('.fa-total').textContent).toContain('Total 1 000,00 € · déjà reçu 400,00 €')
    expect(montant(fenetre).value).toBe('600.00')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Paiement de 600,00 € enregistré · facture soldée')).toBeTruthy()
  })

  it('menu ⋯ d’une facture en retard : « Enregistrer un paiement » ; refus du serveur affiché sous le champ', async () => {
    const refus = ok({ code: 'MONTANT_TROP_ELEVE', detail: 'x', erreurs: [{ champ: 'date', message: 'La date du paiement ne peut pas être dans le futur.' }] }, 400)
    await ouvrirOnglet({ depart: facture(7, 'EN_RETARD'), paiementRefuse: refus })
    fireEvent.click(screen.getByRole('button', { name: 'Autres actions pour la facture de Atelier Durand SARL' }))
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Voir la facture', 'Enregistrer un paiement', 'Annuler par un avoir'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Enregistrer un paiement' }))
    const fenetre = await fenetrePaiement()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect(await within(fenetre).findByText('La date du paiement ne peut pas être dans le futur.')).toBeTruthy()
    expect(within(fenetre).getByLabelText('Date du paiement').getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(within(fenetre).getByLabelText('Date du paiement'), { target: { value: '2026-12-01' } })
    expect(within(fenetre).queryByText('La date du paiement ne peut pas être dans le futur.')).toBeNull()
  })

  it('refus général du serveur : message dans la fenêtre', async () => {
    const refus = ok({ code: 'FACTURE_NON_ENVOYEE', detail: 'x', erreurs: [{ champ: 'facture', message: 'Seule une facture envoyée peut recevoir un paiement.' }] }, 400)
    await ouvrirOnglet({ paiementRefuse: refus })
    fireEvent.click(screen.getByRole('button', { name: 'Encaisser la facture de Atelier Durand SARL' }))
    const fenetre = await fenetrePaiement()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect((await within(fenetre).findByRole('alert')).textContent).toBe('Seule une facture envoyée peut recevoir un paiement.')
    cleanup()
    await ouvrirOnglet({ paiementRefuse: ok({ code: 'SERVEUR', detail: 'Une erreur est survenue.' }, 500) })
    fireEvent.click(screen.getByRole('button', { name: 'Encaisser la facture de Atelier Durand SARL' }))
    const deux = await fenetrePaiement()
    fireEvent.click(within(deux).getByRole('button', { name: 'Enregistrer' }))
    expect((await within(deux).findByRole('alert')).textContent).toBe('Une erreur est survenue.')
  })

  it('« 🔔 Relancer » : appel de l’API puis toast ; erreur : toast d’erreur', async () => {
    const fetchMock = await ouvrirOnglet({ depart: facture(7, 'EN_RETARD') })
    fireEvent.click(screen.getByRole('button', { name: 'Relancer la facture de Atelier Durand SARL' }))
    expect(await screen.findByText('Relance envoyée à Atelier Durand SARL')).toBeTruthy()
    expect(fetchMock.mock.calls.find(([u]) => u.endsWith('/relancer/'))[1].method).toBe('POST')
    cleanup()
    await ouvrirOnglet({ depart: facture(7, 'EN_RETARD'),
      relance: () => ok({ code: 'ENVOI_IMPOSSIBLE', detail: 'L’e-mail n’a pas pu partir. Réessayez dans quelques minutes.' }, 502) })
    fireEvent.click(screen.getByRole('button', { name: 'Relancer la facture de Atelier Durand SARL' }))
    expect(await screen.findByText('L’e-mail n’a pas pu partir. Réessayez dans quelques minutes.')).toBeTruthy()
  })
})

describe('règles de paiement (SCRUM-292)', () => {
  it('message, échéance passée, relance possible, date du jour', () => {
    expect(messagePaiement('abc', '10').bloque).toBe(true)
    expect(messagePaiement('10', '10.00').texte).toBe('✓ La facture sera soldée.')
    expect(echeancePassee({ date_echeance: '2026-12-01' }, '2026-12-24')).toBe(true)
    expect(echeancePassee({ date_echeance: null }, '2026-12-24')).toBe(false)
    expect(peutEtreRelancee({ etat: 'PAYEE_PARTIE', date_echeance: '2000-01-01' })).toBe(true)
    expect(peutEtreRelancee({ etat: 'PAYEE_PARTIE', date_echeance: '2999-01-01' })).toBe(false)
    expect(peutEtreRelancee({ etat: 'ENVOYEE', date_echeance: '2000-01-01' })).toBe(false)
    expect(aujourdhuiIso(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})

describe('« Voir la facture » puis le pied de la fenêtre (SCRUM-292)', () => {
  it('facture en retard : ⋯ → « Voir la facture » ; « Relancer » puis « Enregistrer un paiement » depuis la fenêtre', async () => {
    const fetchMock = await ouvrirOnglet({ depart: facture(7, 'EN_RETARD') })
    const voir = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Autres actions pour la facture de Atelier Durand SARL' }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Voir la facture' }))
      return screen.findByRole('dialog', { name: 'Facture FAC-2026-0007' })
    }
    fireEvent.click(within(await voir()).getByRole('button', { name: '🔔 Relancer' }))
    expect(await screen.findByText('Relance envoyée à Atelier Durand SARL')).toBeTruthy()
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/relancer/'))).toBe(true)
    fireEvent.click(within(await voir()).getByRole('button', { name: 'Enregistrer un paiement' }))
    expect(await fenetrePaiement()).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Facture FAC-2026-0007' })).toBeNull()
  })
})
