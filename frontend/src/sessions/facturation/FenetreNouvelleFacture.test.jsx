import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../../App'
import { ToastProvider } from '../../components/Toast'
import { FenetreNouvelleFacture } from './FenetreNouvelleFacture'
import { corpsFacture, dateEcheance, formulaireInitial, heuresNonSuivies, libelleClient, nombre } from './serviceFacturationSession'

// SCRUM-288 « Créer une facture » : fenêtre « Nouvelle facture » ; GET /sessions/5/factures/preparation/ et
// POST /sessions/5/factures/ simulés
const salarie = (id, nom, extra = {}) => ({
  id, nom, heures_prevues: '21.00', heures_realisees: '21.00', numero_dossier_opco: '', adresse: '', code_postal: '', ville: '',
  numero_contrat: '', ...extra,
})
const DURAND = {
  type: 'ENTREPRISE', id: 3, nom: 'Atelier Durand SARL', adresse: '3 rue Neuve, 69003 Lyon', siren: '123456789',
  financeur: 'OPCO Santé', numero_convention: 'CONV-2026-0001',
  salaries: [salarie(11, 'Léa Martin', { heures_realisees: '19.50', numero_dossier_opco: 'DOS-1' }), salarie(12, 'Paul Durand')],
}
const ZOE = {
  type: 'PARTICULIER', id: 13, nom: 'Zoé Bernard', adresse: '', siren: '', financeur: '', numero_convention: '',
  salaries: [salarie(13, 'Zoé Bernard')],
}
const OPCOS = ['OPCO Atlas', 'OPCO Akto', 'OPCO EP', 'OPCO 2i', 'OPCO Constructys', 'OPCO Mobilités', 'OPCO Ocapiat', 'OPCO Santé',
  'OPCO Uniformation', 'OPCO Afdas', 'OPCO Commerce']
const PREP = {
  session: { date_debut: '2026-12-08', date_fin: '2026-12-10', duree_prevue_heures: '21.00', prix_par_apprenant: '1050.00' },
  delai_paiement: '30', exonere_tva: true, opcos: OPCOS, clients: [DURAND, ZOE],
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function simuler({ prep = PREP, creation = (corps) => ok({ id: 1, client_nom: 'x', corps }, 201) } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/factures/preparation/')) return ok(prep)
    if (url.endsWith('/sessions/5/factures/') && options.method === 'POST') return creation(JSON.parse(options.body))
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function ouvrir(options) {
  const fetchMock = simuler(options)
  const onFermer = vi.fn()
  const onCreee = vi.fn()
  render(<ToastProvider><FenetreNouvelleFacture sessionId={5} onFermer={onFermer} onCreee={onCreee} /></ToastProvider>)
  const fenetre = await screen.findByRole('dialog', { name: 'Nouvelle facture' })
  await within(fenetre).findByLabelText('Client')
  return { fenetre, fetchMock, onFermer, onCreee }
}
const corpsEnvoye = (fetchMock) => JSON.parse(fetchMock.mock.calls.find(([, o]) => o?.method === 'POST')[1].body)
const creer = (fenetre) => fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer la facture' }))
const total = (fenetre) => fenetre.querySelector('.fa-total').textContent

describe('fenêtre « Nouvelle facture » (SCRUM-288)', () => {
  it('pré-remplissage : client, dates, durée, prix, adresse, SIREN, convention, financeur, salariés, échéance, total', async () => {
    const { fenetre } = await ouvrir()
    expect([...within(fenetre).getByLabelText('Client').options].map((o) => o.textContent))
      .toEqual(['Atelier Durand SARL · 2 salariés à facturer', 'Zoé Bernard · particulier'])
    expect(within(fenetre).getByLabelText('Début de la formation').value).toBe('2026-12-08')
    expect(within(fenetre).getByLabelText('Fin de la formation').value).toBe('2026-12-10')
    expect(within(fenetre).getByLabelText('Durée prévue (h)').value).toBe('21')
    expect(within(fenetre).getByLabelText('Prix de la formation HT par apprenant').value).toBe('1050.00')
    expect(within(fenetre).getByText('Repris de la formation (Tarif et financement). Pas de prix horaire.')).toBeTruthy()
    expect(within(fenetre).getByLabelText('Adresse de facturation').value).toBe('3 rue Neuve, 69003 Lyon')
    expect(within(fenetre).getByLabelText('SIREN').value).toBe('123456789')
    expect(within(fenetre).getByLabelText('N° de convention').value).toBe('CONV-2026-0001')
    expect(within(fenetre).getByText('Repris de la convention générée pour cette session')).toBeTruthy()
    expect(within(fenetre).getByLabelText('Financeur').value).toBe('OPCO Santé')
    expect(within(fenetre).getByLabelText('Financeur').options).toHaveLength(12)
    expect(within(fenetre).getByText('Enregistré dans la fiche de l’entreprise')).toBeTruthy()
    expect(within(fenetre).getByText(/une seule facture pour Atelier Durand SARL/)).toBeTruthy()
    expect(within(fenetre).getByLabelText('Heures réalisées par Léa Martin').value).toBe('19.5')
    expect(within(fenetre).getByText('DOS-1')).toBeTruthy()
    expect(within(fenetre).getByLabelText('Montant de Léa Martin').value).toBe('1050.00')
    expect(within(fenetre).getByLabelText('Échéance').value).toBe('30')
    expect(within(fenetre).getByLabelText('Date d’échéance').value).toBe(dateEcheance('30'))
    expect(total(fenetre)).toBe('Total à facturer (TVA exonérée)1 salarié sur la facture1 050,00 €')
    expect(within(fenetre).getByText(/certificat de réalisation de chaque salarié sont ajoutés automatiquement/)).toBeTruthy()
    expect(fenetre.getAttribute('aria-modal')).toBe('true')
  })

  it('heures non suivies : message orange, non bloquant ; pas plus que la durée prévue', async () => {
    const { fenetre } = await ouvrir()
    expect(within(fenetre).getByText('1,5 h non suivies : l’OPCO peut ne rembourser que les heures réalisées. Vérifiez le montant.')).toBeTruthy()
    fireEvent.change(within(fenetre).getByLabelText('Heures réalisées par Léa Martin'), { target: { value: '30' } })
    expect(within(fenetre).getByLabelText('Heures réalisées par Léa Martin').value).toBe('21')
    expect(within(fenetre).queryByText(/non suivies/)).toBeNull()
  })

  it('salarié sans n° de dossier OPCO : case décochée et grisée, puis cochable dès que le n° est saisi', async () => {
    const { fenetre } = await ouvrir()
    const casePaul = within(fenetre).getByLabelText('Facturer Paul Durand')
    expect(casePaul.checked).toBe(false)
    expect(casePaul.disabled).toBe(true)
    expect(within(fenetre).getByText('⚠ Complétez le n° de dossier OPCO pour pouvoir cocher ce salarié.')).toBeTruthy()
    fireEvent.change(within(fenetre).getByLabelText('N° de dossier OPCO de Paul Durand'), { target: { value: 'DOS-2' } })
    expect(casePaul.disabled).toBe(false)
    expect(within(fenetre).queryByText(/Complétez le n° de dossier OPCO/)).toBeNull()
    fireEvent.click(casePaul)
    expect(total(fenetre)).toBe('Total à facturer (TVA exonérée)2 salariés sur la facture2 100,00 €')
    fireEvent.change(within(fenetre).getByLabelText('Financeur'), { target: { value: '' } })
    expect(within(fenetre).getByLabelText('Facturer Paul Durand').disabled).toBe(false)
  })

  it('total : suit les cases, un montant modifié et le prix de la fenêtre (sauf montants modifiés à la main)', async () => {
    const { fenetre } = await ouvrir({ prep: { ...PREP, exonere_tva: false } })
    fireEvent.change(within(fenetre).getByLabelText('N° de dossier OPCO de Paul Durand'), { target: { value: 'DOS-2' } })
    fireEvent.click(within(fenetre).getByLabelText('Facturer Paul Durand'))
    fireEvent.change(within(fenetre).getByLabelText('Montant de Paul Durand'), { target: { value: '900' } })
    expect(total(fenetre)).toBe('Total à facturer (HT)2 salariés sur la facture1 950,00 €')
    fireEvent.change(within(fenetre).getByLabelText('Prix de la formation HT par apprenant'), { target: { value: '1000' } })
    expect(within(fenetre).getByLabelText('Montant de Léa Martin').value).toBe('1000')
    expect(within(fenetre).getByLabelText('Montant de Paul Durand').value).toBe('900')
    fireEvent.click(within(fenetre).getByLabelText('Facturer Léa Martin'))
    expect(total(fenetre)).toBe('Total à facturer (HT)1 salarié sur la facture900,00 €')
  })

  it('aucune convention : message orange non bloquant ; aucun salarié coché : création bloquée', async () => {
    const { fenetre, fetchMock } = await ouvrir({ prep: { ...PREP, clients: [{ ...DURAND, numero_convention: '' }] } })
    expect(within(fenetre).getByText('Aucune convention générée pour cette entreprise dans cette session.')).toBeTruthy()
    fireEvent.click(within(fenetre).getByLabelText('Facturer Léa Martin'))
    creer(fenetre)
    expect(await within(fenetre).findByText('Cochez au moins un salarié.')).toBeTruthy()
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false)
  })

  it('particulier : adresse obligatoire (message orange et toast), puis création', async () => {
    const { fenetre, fetchMock, onCreee } = await ouvrir()
    fireEvent.change(within(fenetre).getByLabelText('Client'), { target: { value: 'PARTICULIER-13' } })
    expect(within(fenetre).getByLabelText('N° de contrat de formation').value).toBe('')
    expect(within(fenetre).getByText('Aucun contrat généré pour cet apprenant dans cette session.')).toBeTruthy()
    expect(within(fenetre).getByLabelText('Apprenant').value).toBe('Zoé Bernard')
    expect(within(fenetre).queryByLabelText('Financeur')).toBeNull()
    creer(fenetre)
    expect(await within(fenetre).findByText('Indiquez l’adresse de l’apprenant : elle est obligatoire sur la facture.')).toBeTruthy()
    expect(screen.getByText('Indiquez l’adresse de l’apprenant')).toBeTruthy() // toast
    const rue = within(fenetre).getByLabelText('Adresse (n° et rue)')
    expect(rue.getAttribute('aria-invalid')).toBe('true')
    expect(rue.getAttribute('aria-describedby')).toBe('fa-adresse-aide')
    fireEvent.change(rue, { target: { value: '3 place Bellecour' } })
    fireEvent.change(within(fenetre).getByLabelText('Code postal'), { target: { value: '69002' } })
    fireEvent.change(within(fenetre).getByLabelText('Ville'), { target: { value: 'Lyon' } })
    expect(within(fenetre).getByText('Obligatoire sur la facture · enregistrée dans la fiche de l’apprenant')).toBeTruthy()
    creer(fenetre)
    await waitFor(() => expect(onCreee).toHaveBeenCalled())
    expect(onCreee.mock.calls[0][1]).toBe('Zoé Bernard')
    expect(corpsEnvoye(fetchMock)).toMatchObject({
      client: { type: 'PARTICULIER', id: 13 }, financeur: '',
      adresse: { adresse: '3 place Bellecour', code_postal: '69002', ville: 'Lyon' },
      lignes: [{ apprenant: 13, heures_realisees: '21', numero_dossier_opco: '', montant_ht: '1050.00' }],
    })
  })

  it('facturer un salarié à titre personnel : la fenêtre passe en particulier pour ce salarié', async () => {
    const { fenetre, fetchMock } = await ouvrir()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Facturer un salarié à titre personnel' }))
    fireEvent.change(within(fenetre).getByLabelText('Salarié à facturer à titre personnel'), { target: { value: '12' } })
    expect(within(fenetre).getByLabelText('Client').value).toBe('')
    expect(within(fenetre).getByLabelText('Apprenant').value).toBe('Paul Durand')
    fireEvent.change(within(fenetre).getByLabelText('Adresse (n° et rue)'), { target: { value: '1 rue A' } })
    fireEvent.change(within(fenetre).getByLabelText('Code postal'), { target: { value: '69001' } })
    fireEvent.change(within(fenetre).getByLabelText('Ville'), { target: { value: 'Lyon' } })
    creer(fenetre)
    await waitFor(() => expect(corpsEnvoye(fetchMock).client).toEqual({ type: 'PARTICULIER', id: 12 }))
    fireEvent.change(within(fenetre).getByLabelText('Client'), { target: { value: 'ENTREPRISE-3' } })
    expect(within(fenetre).getByLabelText('Financeur')).toBeTruthy()
  })

  it('un seul salarié : « à titre personnel » passe directement en particulier', async () => {
    const { fenetre } = await ouvrir({ prep: { ...PREP, clients: [{ ...DURAND, salaries: [DURAND.salaries[0]] }] } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Facturer un salarié à titre personnel' }))
    expect(within(fenetre).getByLabelText('Apprenant').value).toBe('Léa Martin')
    expect(within(fenetre).getByText('1,5 h non suivies : le financeur peut ne payer que les heures réalisées. Vérifiez le montant.')).toBeTruthy()
  })

  it('erreurs du serveur : sous le champ, avec un toast ; la fenêtre reste ouverte', async () => {
    const erreur = () => ok({ code: 'DOSSIER_OPCO_REQUIS', detail: 'x', erreurs: [
      { champ: 'lignes.11.numero_dossier_opco', message: 'Complétez le n° de dossier OPCO.' },
      { champ: 'date_fin', message: 'Vérifiez les dates de début et de fin de la formation.' }] }, 400)
    const { fenetre, onCreee } = await ouvrir({ creation: erreur })
    creer(fenetre)
    expect(await within(fenetre).findByText('Vérifiez les dates de début et de fin de la formation.')).toBeTruthy()
    expect(screen.getAllByText('Complétez le n° de dossier OPCO.').length).toBe(2) // sous la ligne + toast
    expect(onCreee).not.toHaveBeenCalled()
    expect(within(fenetre).getByRole('button', { name: 'Créer la facture' }).disabled).toBe(false)
  })

  it('erreur réseau : toast ; Annuler ferme sans rien enregistrer', async () => {
    const { fenetre, fetchMock, onFermer } = await ouvrir({ creation: () => { throw new TypeError('réseau') } })
    creer(fenetre)
    expect(await screen.findByText('Le serveur ne répond pas : vérifiez que le backend est lancé.')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(onFermer).toHaveBeenCalled()
    expect(fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST')).toHaveLength(1)
  })

  it('plus personne à facturer : message, création impossible', async () => {
    simuler({ prep: { ...PREP, clients: [] } })
    render(<FenetreNouvelleFacture sessionId={5} onFermer={() => {}} onCreee={() => {}} />)
    expect(await screen.findByText('Tous les apprenants de la session ont déjà une facture.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Créer la facture' }).disabled).toBe(true)
  })

  it('préparation impossible : message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ code: 'SESSION_INTROUVABLE', detail: 'Session introuvable' }, 404)))
    render(<FenetreNouvelleFacture sessionId={5} onFermer={() => {}} onCreee={() => {}} />)
    expect(await screen.findByText(/Session introuvable/)).toBeTruthy()
  })

  it('depuis l’onglet : « Créer une facture » ouvre la fenêtre ; après création : fermée, liste relue, toast', async () => {
    const FICHE = { id: 5, formation_intitule: 'Excel', date_debut: '2026-12-08', date_fin: '2026-12-10', modalite: 'PRESENTIEL',
      lieu: 'Lyon', lien_classe_virtuelle: '', duree_heures: 21, nombre_places: 8, formateurs: [], entreprises: [], nombre_apprenants: 3,
      nombre_formateurs: 0, nombre_entreprises: 0, nombre_jours: 3, statut: 'PREVUE', date_annulation: null }
    const ONGLET = { affichage_montants: 'TTC', exonere_tva: true, session_annulee: false, emargement_cloture: true,
      a_facturer: { montant_ht: '3150.00', montant_ttc: '3150.00', nombre_apprenants: 3 },
      en_attente: { montant_ttc: '0.00', montant_retard_ttc: '0.00' }, encaisse: { montant_ttc: '0.00', pourcentage: null }, factures: [] }
    let lectures = 0
    vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
      if (url.endsWith('/sessions/5/')) return ok(FICHE)
      if (url.endsWith('/sessions/5/facturation/')) { lectures += 1; return ok(ONGLET) }
      if (url.endsWith('/factures/preparation/')) return ok(PREP)
      if (url.endsWith('/sessions/5/factures/') && options.method === 'POST') return ok({ id: 9 }, 201)
      return ok([])
    }))
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Facturation' }))
    fireEvent.click(await screen.findByRole('button', { name: /Créer une facture/ }))
    const fenetre = await screen.findByRole('dialog', { name: 'Nouvelle facture' })
    await within(fenetre).findByLabelText('Client')
    creer(fenetre)
    expect(await screen.findByText('Facture créée pour Atelier Durand SARL')).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Nouvelle facture' })).toBeNull()
    expect(lectures).toBe(2)
  })

  it('règles : libellés, nombres, heures non suivies, corps envoyé', () => {
    expect(libelleClient({ ...DURAND, salaries: [DURAND.salaries[0]] })).toBe('Atelier Durand SARL · 1 salarié à facturer')
    expect(nombre('1 050,5')).toBe(1050.5)
    expect(Number.isNaN(nombre(''))).toBe(true)
    expect(heuresNonSuivies(21, 21)).toBeNull()
    expect(dateEcheance('RECEPTION', new Date(2026, 11, 23))).toBe('23/12/2026')
    expect(dateEcheance('45', new Date(2026, 11, 23))).toBe('06/02/2027')
    const form = formulaireInitial(PREP, { ...DURAND, financeur: 'OPCO Inconnu' })
    expect(form.financeur).toBe('')
    expect(corpsFacture(DURAND, { ...form, convention: ' CONV ' })).toMatchObject({ numero_convention: 'CONV', adresse: null,
      lignes: [{ apprenant: 11, numero_dossier_opco: 'DOS-1' }] }) // Paul : pas de dossier, donc pas coché
  })
})
