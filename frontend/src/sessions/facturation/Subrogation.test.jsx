import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../components/Toast'
import { FenetreNouvelleFacture } from './FenetreNouvelleFacture'
import { OngletFacturation } from './OngletFacturation'
import { corpsFacture, detailClient, formulaireBrouillon, formulaireInitial, lieeAnnulable, messageCreation, partage,
  partOpco } from './serviceFacturationSession'

// SCRUM-301 « Facturer l'OPCO directement (subrogation) et le reste à charge » : « Qui paie ? » dans la fenêtre
// « Nouvelle facture », lignes de la liste, menu ⋯, fenêtre « Déposer sur le portail », avoir d'une facture liée
const salarie = (id, nom, extra = {}) => ({
  id, nom, heures_prevues: '14.00', heures_realisees: '14.00', numero_dossier_opco: '', adresse: '', code_postal: '', ville: '',
  numero_contrat: '', ...extra,
})
const DURAND = {
  type: 'ENTREPRISE', id: 3, nom: 'Atelier Durand SARL', adresse: '3 rue Neuve, 69003 Lyon', siren: '123456789',
  financeur: 'OPCO Santé', numero_convention: 'CONV-1',
  coordonnees_opco: { raison_sociale: 'OPCO Santé', adresse: '31 rue Anatole France, 92300 Levallois', siret: '85129663200015',
    email: 'factures@opco-sante.fr' },
  salaries: [salarie(11, 'Léa Martin', { numero_dossier_opco: 'DOS-1' }), salarie(12, 'Paul Durand', { numero_dossier_opco: 'DOS-2' })],
}
const PREP = {
  session: { date_debut: '2026-12-07', date_fin: '2026-12-08', duree_prevue_heures: '14.00', prix_par_apprenant: '1050.00' },
  delai_paiement: '30', exonere_tva: true, opcos: ['OPCO Atlas', 'OPCO Santé'], clients: [DURAND],
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

// ---- Fenêtre « Nouvelle facture » ----

async function ouvrirCreation({ prep = PREP, creation = () => ok({ id: 1 }, 201) } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/factures/preparation/')) return ok(prep)
    if (options.method === 'POST') return creation(JSON.parse(options.body))
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  const onCreee = vi.fn()
  render(<ToastProvider><FenetreNouvelleFacture sessionId={5} onFermer={vi.fn()} onCreee={onCreee} /></ToastProvider>)
  const fenetre = await screen.findByRole('dialog', { name: 'Nouvelle facture' })
  await within(fenetre).findByLabelText('Client')
  return { fenetre, fetchMock, onCreee }
}
const payeOpco = (fenetre) => fireEvent.click(within(fenetre).getByLabelText(/L’OPCO directement/))
const partage$ = (fenetre) => fenetre.querySelector('.fa-partage').textContent
const corps = (fetchMock) => JSON.parse(fetchMock.mock.calls.find(([, o]) => o?.method === 'POST')[1].body)

describe('« Qui paie ? » (SCRUM-301)', () => {
  it('l’entreprise par défaut ; « L’OPCO directement » affiche les coordonnées pré-remplies et le montant pris en charge', async () => {
    const { fenetre } = await ouvrirCreation()
    expect(within(fenetre).getByLabelText(/L’entreprise/).checked).toBe(true)
    expect(within(fenetre).getByText('elle se fait rembourser par son OPCO')).toBeTruthy()
    expect(within(fenetre).queryByLabelText('Raison sociale de l’OPCO *')).toBeNull()
    expect(fenetre.querySelector('.fa-partage')).toBeNull()
    payeOpco(fenetre)
    expect(within(fenetre).getByLabelText('Raison sociale de l’OPCO *').value).toBe('OPCO Santé')
    expect(within(fenetre).getByLabelText('SIRET de l’OPCO *').placeholder).toBe('14 chiffres')
    expect(within(fenetre).getByLabelText('Adresse de l’OPCO *').placeholder).toBe('ex. 12 rue …, 75000 Paris')
    expect(within(fenetre).getByLabelText('E-mail de facturation de l’OPCO').value).toBe('factures@opco-sante.fr')
    expect(within(fenetre).getByText('Gardés pour cet OPCO et pré-remplis la fois suivante')).toBeTruthy()
    expect(within(fenetre).getByText('Montant pris en charge par OPCO Santé')).toBeTruthy()
    expect(within(fenetre).getByText('dossier DOS-1 · sur 1 050,00 €')).toBeTruthy()
    expect(partage$(fenetre)).toBe('OPCO Santé prend tout en charge : une seule facture, adressée à OPCO Santé « pour le compte de » Atelier Durand SARL.')
    expect(fenetre.querySelector('.fa-partage').getAttribute('aria-live')).toBe('polite')
    fireEvent.click(within(fenetre).getByLabelText(/L’entreprise/))
    expect(within(fenetre).queryByLabelText('Raison sociale de l’OPCO *')).toBeNull()
  })

  it('800 € pris en charge sur 1 050 € : deux factures liées ; corps envoyé et toast', async () => {
    const { fenetre, fetchMock, onCreee } = await ouvrirCreation({
      creation: () => ok({ id: 1, client_nom: 'OPCO Santé', subrogation: true, factures: [{ id: 1 }, { id: 2 }] }, 201) })
    payeOpco(fenetre)
    fireEvent.change(within(fenetre).getByLabelText('Montant pris en charge pour Léa Martin'), { target: { value: '800' } })
    expect(partage$(fenetre)).toBe('Reste à charge de Atelier Durand SARL : 250,00 €. Deux factures liées seront créées : '
      + '1 850,00 € à OPCO Santé et 250,00 € à Atelier Durand SARL.')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer la facture' }))
    await waitFor(() => expect(onCreee).toHaveBeenCalled())
    const envoye = corps(fetchMock)
    expect(envoye.qui_paie).toBe('OPCO')
    expect(envoye.opco).toEqual({ raison_sociale: 'OPCO Santé', adresse: '31 rue Anatole France, 92300 Levallois',
      siret: '85129663200015', email: 'factures@opco-sante.fr' })
    expect(envoye.lignes.map((l) => l.montant_pris_en_charge)).toEqual(['800', '1050'])
    expect(messageCreation(onCreee.mock.calls[0][0], onCreee.mock.calls[0][1]))
      .toBe('Deux factures créées : OPCO Santé et reste à charge pour Atelier Durand SARL')
  })

  it('un montant trop élevé est ramené au montant du salarié, avec un toast', async () => {
    const { fenetre } = await ouvrirCreation()
    payeOpco(fenetre)
    const champ = within(fenetre).getByLabelText('Montant pris en charge pour Paul Durand')
    fireEvent.change(champ, { target: { value: '1200' } })
    expect(champ.value).toBe('1050')
    expect(await screen.findByText('Le montant pris en charge ne peut pas dépasser 1 050,00 €')).toBeTruthy()
  })

  it('coordonnées de l’OPCO manquantes : champs en orange, toast, rien n’est envoyé ; corrigé : l’erreur disparaît', async () => {
    const { fenetre, fetchMock } = await ouvrirCreation({ prep: { ...PREP, clients: [{ ...DURAND, coordonnees_opco: undefined }] } })
    payeOpco(fenetre)
    expect(within(fenetre).getByLabelText('Raison sociale de l’OPCO *').value).toBe('')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer la facture' }))
    expect(await screen.findByText('Complétez les coordonnées de l’OPCO')).toBeTruthy()
    for (const libelle of ['Raison sociale de l’OPCO *', 'SIRET de l’OPCO *', 'Adresse de l’OPCO *']) {
      expect(within(fenetre).getByLabelText(libelle).className).toContain('fa-err')
    }
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false)
    fireEvent.change(within(fenetre).getByLabelText('SIRET de l’OPCO *'), { target: { value: '85129663200015' } })
    expect(within(fenetre).getByLabelText('SIRET de l’OPCO *').className).not.toContain('fa-err')
    // L'OPCO choisi devient la raison sociale proposée tant qu'elle n'a pas été saisie autrement
    fireEvent.change(within(fenetre).getByLabelText('Financeur'), { target: { value: 'OPCO Atlas' } })
    expect(within(fenetre).getByLabelText('Raison sociale de l’OPCO *').value).toBe('OPCO Atlas')
  })

  it('erreur du serveur sur le montant pris en charge : affichée sous le salarié', async () => {
    const message = 'Le montant pris en charge ne peut pas dépasser 1 050,00 €.'
    const { fenetre } = await ouvrirCreation({
      creation: () => ok({ code: 'DONNEES_INVALIDES', erreurs: [{ champ: 'lignes.11.montant_pris_en_charge', message }] }, 400) })
    payeOpco(fenetre)
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer la facture' }))
    expect((await within(fenetre).findAllByText(message)).length).toBeGreaterThan(0)
  })
})

describe('règles de la subrogation (SCRUM-301)', () => {
  const form = formulaireInitial(PREP, DURAND)

  it('part de l’OPCO, partage, corps envoyé quand l’entreprise paie', () => {
    expect(partOpco({ montant: '1050', pec: null })).toBe(1050)
    expect(partOpco({ montant: '1050', pec: '-3' })).toBe(0)
    expect(partOpco({ montant: '1050', pec: 'abc' })).toBe(0)
    expect(partage({ ...form, qui: 'OPCO', lignes: form.lignes.map((l, i) => ({ ...l, pec: i ? null : '800' })) }, true))
      .toEqual({ opco: 1850, reste: 250 })
    const envoye = corpsFacture(DURAND, form)
    expect(envoye.qui_paie).toBe('ENTREPRISE')
    expect(envoye.opco).toBeUndefined()
    expect(envoye.lignes[0].montant_pris_en_charge).toBeUndefined()
  })

  it('brouillon lié repris : « L’OPCO directement », coordonnées et parts', () => {
    const brouillon = { client: { type: 'ENTREPRISE', id: 3 }, date_debut: '2026-12-07', date_fin: '2026-12-08', duree_prevue_heures: '14',
      prix_unitaire_ht: '1050.00', numero_convention: 'CONV-1', financeur: 'OPCO Santé', delai_paiement: '30', adresse: null,
      qui_paie: 'OPCO', opco: { ...DURAND.coordonnees_opco, adresse: '1 place Neuve' },
      lignes: [{ apprenant: 11, heures_realisees: '14', numero_dossier_opco: 'DOS-1', montant_ht: '1050.00', montant_pris_en_charge: '800.00' }] }
    const repris = formulaireBrouillon(PREP, DURAND, brouillon)
    expect(repris.opco.adresse).toBe('1 place Neuve')
    expect(repris.qui).toBe('OPCO')
    expect(repris.lignes.map((l) => l.pec)).toEqual(['800.00', null])
    expect(formulaireBrouillon(PREP, DURAND, { ...brouillon, qui_paie: 'ENTREPRISE', opco: undefined }).qui).toBe('ENTREPRISE')
  })

  it('lignes de la liste, toasts de création, facture liée annulable', () => {
    const base = { type_client: 'OPCO', salaries: ['Léa Martin', 'Paul Durand'] }
    expect(detailClient({ ...base, subrogation: true, pour_le_compte_de: 'Atelier Durand SARL' }))
      .toBe('pour Atelier Durand SARL · subrogation · Léa Martin, Paul Durand')
    const reste = { type_client: 'ENTREPRISE', salaries: ['Léa Martin'], reste_a_charge: true }
    expect(detailClient({ ...reste, facture_liee: { numero: null, client_nom: 'OPCO Santé' } }))
      .toBe('Reste à charge · Léa Martin · liée à la facture de OPCO Santé')
    expect(detailClient({ ...reste, facture_liee: { numero: 'FAC-2026-0007', client_nom: 'OPCO Santé' } }))
      .toBe('Reste à charge · Léa Martin · liée à FAC-2026-0007')
    expect(messageCreation({ subrogation: true, client_nom: 'OPCO Santé', factures: [{}] }, 'Atelier Durand SARL'))
      .toBe('Facture créée pour OPCO Santé (pour le compte de Atelier Durand SARL)')
    expect(messageCreation({ id: 1 }, 'Atelier Durand SARL')).toBe('Facture créée pour Atelier Durand SARL')
    expect(lieeAnnulable({ facture_liee: { etat: 'ENVOYEE' } })).toBe(true)
    expect(lieeAnnulable({ facture_liee: { etat: 'PAYEE_PARTIE' } })).toBe(false)
    expect(lieeAnnulable({ facture_liee: null })).toBe(false)
  })
})

// ---- Onglet : menu ⋯, dépôt sur le portail, avoir d'une facture liée ----

const facture = (id, etat, extra = {}) => ({
  id, numero: etat === 'CREEE' ? null : `FAC-2026-000${id}`, type_client: 'OPCO', client_nom: 'OPCO Santé', salaries: ['Léa Martin'],
  montant_ht: '800.00', montant_ttc: '800.00', reste_ttc: '800.00', etat, date_envoi: '2026-12-11', date_echeance: '2099-01-01',
  date_dernier_paiement: null, date_relance: null, subrogation: true, reste_a_charge: false, pour_le_compte_de: 'Atelier Durand SARL',
  facture_liee: null, ...extra,
})
const DEPOT = {
  blocages: [], numero_prevu: 'FAC-2026-0003', opco: 'OPCO Santé', pour_le_compte_de: 'Atelier Durand SARL', montant_ttc: '800.00',
  salaries: [{ nom: 'Léa Martin', dossier: 'DOS-1' }], portail_url: '',
  pieces: [{ nom: 'Facture FAC-2026-0003.pdf', url: '/factures/1/pdf/' },
    { nom: 'Certificat de réalisation · Léa Martin.pdf', url: '/factures/1/depot/certificats/11/' }],
}

function simulerOnglet({ factures, depot = () => ok(DEPOT), deposer = () => ok({ numero: 'FAC-2026-0003' }),
  avoir = () => ok({ id: 5, numero: 'AV-2026-0001', facture: 'FAC-2026-0001', avoirs: [{}, {}] }, 201), piece = () => ({
    ok: true, status: 200, blob: async () => new Blob(['%PDF']) }) }) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/depot/')) return options.method === 'POST' ? deposer(JSON.parse(options.body)) : depot()
    if (url.endsWith('/avoir/')) return avoir(JSON.parse(options.body))
    if (url.includes('/pdf/') || url.includes('/certificats/')) return piece()
    return ok({ affichage_montants: 'TTC', exonere_tva: true, session_annulee: false, emargement_cloture: true,
      a_facturer: { montant_ht: '0.00', montant_ttc: '0.00', nombre_apprenants: 0 },
      en_attente: { montant_ttc: '0.00', montant_retard_ttc: '0.00' }, encaisse: { montant_ttc: '0.00', pourcentage: null }, factures })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function ouvrirOnglet(options) {
  const fetchMock = simulerOnglet(options)
  const routeur = createMemoryRouter([{ path: '/', element: <ToastProvider><OngletFacturation session={{ id: 5 }} /></ToastProvider> }])
  render(<RouterProvider router={routeur} />)
  await screen.findAllByRole('row')
  return fetchMock
}
const action = (libelle) => {
  fireEvent.click(screen.getByRole('button', { name: 'Autres actions pour la facture de OPCO Santé' }))
  fireEvent.click(screen.getByRole('menuitem', { name: libelle }))
}

describe('dépôt sur le portail de l’OPCO (SCRUM-301)', () => {
  it('menu ⋯ d’une facture OPCO « Créée » : « Déposer sur le portail » en premier ; ligne de la liste', async () => {
    await ouvrirOnglet({ factures: [facture(1, 'CREEE')] })
    expect(screen.getByText('pour Atelier Durand SARL · subrogation · Léa Martin')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Autres actions pour la facture de OPCO Santé' }))
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent))
      .toEqual(['⇪ Déposer sur le portail de l’OPCO', '✉ Envoyer par e-mail', 'Modifier', 'Supprimer le brouillon'])
  })

  it('fenêtre : rappel, pièces à télécharger, n° de dépôt ; « J’ai déposé la facture » : toast', async () => {
    const creerUrl = vi.fn(() => 'blob:piece')
    vi.stubGlobal('URL', { createObjectURL: creerUrl, revokeObjectURL: vi.fn() })
    const fetchMock = await ouvrirOnglet({ factures: [facture(1, 'CREEE')] })
    action('⇪ Déposer sur le portail de l’OPCO')
    const fenetre = await screen.findByRole('dialog', { name: 'Déposer sur le portail de OPCO Santé' })
    await within(fenetre).findByText('1. Téléchargez les pièces à déposer')
    expect(within(fenetre).getByText(/Le logiciel n’est pas relié au portail de l’OPCO/)).toBeTruthy()
    expect(within(fenetre).getByText(/Facture FAC-2026-0003 · pour le compte de Atelier Durand SARL/)).toBeTruthy()
    expect(within(fenetre).getByText('Léa Martin (dossier DOS-1)')).toBeTruthy()
    expect(within(fenetre).getByText('2. Déposez-les sur le portail de OPCO Santé')).toBeTruthy()
    expect(within(fenetre).queryByText('↗ Ouvrir le portail')).toBeNull()  // pas d'adresse connue
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Télécharger Certificat de réalisation · Léa Martin.pdf' }))
    await waitFor(() => expect(creerUrl).toHaveBeenCalled())
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/factures/1/depot/certificats/11/'))).toBe(true)
    fireEvent.change(within(fenetre).getByLabelText(/3\. N° de dépôt/), { target: { value: ' OS-DEP-2026-1187 ' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: '✓ J’ai déposé la facture' }))
    expect(await screen.findByText('Facture déposée sur le portail de OPCO Santé · FAC-2026-0003')).toBeTruthy()
    const envoi = fetchMock.mock.calls.find(([u, o]) => u.endsWith('/depot/') && o?.method === 'POST')
    expect(JSON.parse(envoi[1].body)).toEqual({ numero_depot: 'OS-DEP-2026-1187' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lien du portail s’il est connu ; dépôt refusé : message dans la fenêtre ; pièce introuvable : toast', async () => {
    await ouvrirOnglet({ factures: [facture(1, 'CREEE')], depot: () => ok({ ...DEPOT, portail_url: 'https://portail.exemple.fr' }),
      deposer: () => ok({ code: 'FACTURE_DEJA_ENVOYEE', detail: 'Cette facture a déjà été envoyée : rechargez la page.' }, 409),
      piece: () => ok({ detail: 'Facture introuvable' }, 404) })
    action('⇪ Déposer sur le portail de l’OPCO')
    const fenetre = await screen.findByRole('dialog', { name: 'Déposer sur le portail de OPCO Santé' })
    expect((await within(fenetre).findByText('↗ Ouvrir le portail')).getAttribute('href')).toBe('https://portail.exemple.fr')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Télécharger Facture FAC-2026-0003.pdf' }))
    expect(await screen.findByText('Facture introuvable')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: '✓ J’ai déposé la facture' }))
    expect((await within(fenetre).findByRole('alert')).textContent).toBe('Cette facture a déjà été envoyée : rechargez la page.')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('émargement pas clôturé : « Envoi impossible pour le moment » ; chargement en échec', async () => {
    await ouvrirOnglet({ factures: [facture(1, 'CREEE')], depot: () => ok({ ...DEPOT, blocages: ['EMARGEMENT'] }) })
    action('⇪ Déposer sur le portail de l’OPCO')
    const fenetre = await screen.findByRole('dialog', { name: 'Envoi impossible pour le moment' })
    expect(within(fenetre).getByText(/L’émargement de la session n’est pas encore clôturé/)).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fermer' }))
    cleanup()
    await ouvrirOnglet({ factures: [facture(1, 'CREEE')], depot: () => ok({ detail: 'Erreur' }, 500) })
    action('⇪ Déposer sur le portail de l’OPCO')
    const enEchec = await screen.findByRole('dialog', { name: 'Déposer sur le portail de OPCO Santé' })
    fireEvent.click(await within(enEchec).findByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('avoir d’une facture liée (SCRUM-301)', () => {
  it('« Annuler aussi … par un avoir » coché par défaut ; deux avoirs : toast', async () => {
    const fetchMock = await ouvrirOnglet({ factures: [facture(1, 'ENVOYEE', {
      facture_liee: { id: 2, numero: 'FAC-2026-0002', client_nom: 'Atelier Durand SARL', etat: 'ENVOYEE' } })] })
    action('Annuler par un avoir')
    const fenetre = await screen.findByRole('dialog')
    expect(within(fenetre).getByText(/Cette facture est liée à/).textContent).toBe('Cette facture est liée à FAC-2026-0002 (reste à charge).')
    const case_ = within(fenetre).getByLabelText('Annuler aussi FAC-2026-0002 par un avoir')
    expect(case_.checked).toBe(true)
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer l’avoir' }))
    expect(await screen.findByText('Deux avoirs créés : les deux factures liées sont annulées')).toBeTruthy()
    expect(JSON.parse(fetchMock.mock.calls.find(([u]) => u.endsWith('/avoir/'))[1].body)).toEqual({ motif: 'ERREUR', annuler_liee: true })
  })

  it('reste à charge lié à un brouillon OPCO : case décochée, un seul avoir', async () => {
    const reste = { type_client: 'ENTREPRISE', client_nom: 'Atelier Durand SARL', subrogation: false, reste_a_charge: true, pour_le_compte_de: '' }
    const fetchMock = await ouvrirOnglet({ avoir: () => ok({ id: 5, numero: 'AV-2026-0001', facture: 'FAC-2026-0001', avoirs: [{}] }, 201),
      factures: [facture(1, 'ENVOYEE', { ...reste, facture_liee: { id: 2, numero: null, client_nom: 'OPCO Santé', etat: 'CREEE' } })] })
    expect(screen.getByText('Reste à charge · Léa Martin · liée à la facture de OPCO Santé')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Autres actions pour la facture de Atelier Durand SARL' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Annuler par un avoir' }))
    const fenetre = await screen.findByRole('dialog')
    expect(within(fenetre).getByText(/Cette facture est liée à/).textContent)
      .toBe('Cette facture est liée à la facture liée (brouillon) (part de l’OPCO).')
    fireEvent.click(within(fenetre).getByLabelText('Annuler aussi la facture liée (brouillon) par un avoir'))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer l’avoir' }))
    expect(await screen.findByText('Avoir AV-2026-0001 créé : la facture FAC-2026-0001 est annulée')).toBeTruthy()
    expect(JSON.parse(fetchMock.mock.calls.find(([u]) => u.endsWith('/avoir/'))[1].body).annuler_liee).toBe(false)
  })
})
