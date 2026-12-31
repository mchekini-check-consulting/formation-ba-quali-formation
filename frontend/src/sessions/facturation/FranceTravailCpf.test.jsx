import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../components/Toast'
import { FenetreNouvelleFacture } from './FenetreNouvelleFacture'
import { FenetrePaiement } from './FenetrePaiement'
import { OngletFacturation } from './OngletFacturation'
import { actionFacture, corpsFacture, formulaireBrouillon, formulaireInitial, statutFacture } from './serviceFacturationSession'

// SCRUM-291 « Facturer un particulier financé par France Travail ou le CPF » : « Financement » dans la fenêtre
// « Nouvelle facture », lignes de la liste, menu ⋯ et pied de la fenêtre, « Déposer sur Chorus Pro » et
// « Déclarer la réalisation sur EDOF »
const NADIA = {
  type: 'PARTICULIER', id: 13, nom: 'Nadia Haddad', adresse: '', siren: '', financeur: '', numero_convention: 'CTR-1',
  structure_france_travail: { raison_sociale: 'France Travail DR Auvergne-Rhône-Alpes', siret: '13000548119820' },
  salaries: [{ id: 13, nom: 'Nadia Haddad', heures_prevues: '14.00', heures_realisees: '12.50', numero_dossier_opco: '', adresse: '',
    code_postal: '', ville: '', numero_contrat: 'CTR-1' }],
}
const PREP = {
  session: { date_debut: '2026-12-07', date_fin: '2026-12-08', duree_prevue_heures: '14.00', prix_par_apprenant: '1050.00' },
  delai_paiement: '30', exonere_tva: true, opcos: ['OPCO Santé'], clients: [NADIA],
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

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
const choisir = (fenetre, financement) => fireEvent.click(within(fenetre).getByRole('radio', { name: new RegExp(financement) }))
const creer = (fenetre) => fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer la facture' }))
const corps = (fetchMock) => JSON.parse(fetchMock.mock.calls.find(([, o]) => o?.method === 'POST')[1].body)

describe('« Financement » d’un particulier (SCRUM-291)', () => {
  it('paiement personnel par défaut : adresse et contrat ; les deux autres choix les remplacent', async () => {
    const { fenetre } = await ouvrirCreation()
    const choix = within(fenetre).getAllByRole('radio')
    expect(choix.map((c) => c.closest('label').textContent)).toEqual(['Paiement personnelfacturé à Nadia Haddad', 'CPFdéclaré sur EDOF',
      'France Travaildéposé sur Chorus Pro'])
    expect(choix[0].checked).toBe(true)
    expect(within(fenetre).getByText('Adresse de l’apprenant *')).toBeTruthy()
    expect(within(fenetre).getByLabelText('N° de contrat de formation')).toBeTruthy()
    choisir(fenetre, 'France Travail')
    expect(within(fenetre).queryByText('Adresse de l’apprenant *')).toBeNull()
    expect(within(fenetre).queryByLabelText('N° de contrat de formation')).toBeNull()
    expect(within(fenetre).getByLabelText('Structure France Travail').value).toBe('France Travail DR Auvergne-Rhône-Alpes')
    expect(within(fenetre).getByLabelText('SIRET de la structure').value).toBe('13000548119820')
    expect(within(fenetre).getByText('Gardés pour les prochaines factures')).toBeTruthy()
    expect(within(fenetre).getByLabelText('N° de convention / d’engagement').placeholder).toBe('ex. 41C12G33456789')
    expect(within(fenetre).getByText('12 caractères minimum, sinon Chorus Pro rejette la facture')).toBeTruthy()
    expect(fenetre.querySelector('.fa-info-depot').textContent).toBe('ℹ Pas d’e-mail : vous déposerez la facture vous-même sur Chorus '
      + 'Pro (site de l’État pour les factures au secteur public), avec les états de présence signés et le bilan de fin de formation.')
    choisir(fenetre, 'CPF')
    expect(within(fenetre).getByLabelText('Payé par').value).toBe('Caisse des Dépôts (Mon Compte Formation)')
    expect(within(fenetre).getByLabelText('N° de dossier CPF').placeholder).toBe('ex. 7 0123 4567 8901')
    expect(fenetre.querySelector('.fa-info-depot').textContent).toBe('ℹ Avec le CPF, aucune facture n’est envoyée à l’apprenant : vous '
      + 'déclarerez vous-même la réalisation sur EDOF (votre espace sur Mon Compte Formation), puis la Caisse des Dépôts paie l’organisme.')
  })

  it('France Travail : n° d’engagement trop court refusé (champ orange, toast) ; corrigé : facture créée', async () => {
    const { fenetre, fetchMock, onCreee } = await ouvrirCreation()
    choisir(fenetre, 'France Travail')
    fireEvent.change(within(fenetre).getByLabelText('N° de convention / d’engagement'), { target: { value: '41C 12G 33' } })
    creer(fenetre)
    expect(await screen.findByText('Le n° de convention France Travail doit faire au moins 12 caractères')).toBeTruthy()
    const champ = within(fenetre).getByLabelText('N° de convention / d’engagement')
    expect(champ.className).toContain('fa-err')
    expect(within(fenetre).getByText('Le n° de convention France Travail doit faire au moins 12 caractères.')).toBeTruthy()
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false)
    fireEvent.change(champ, { target: { value: '41C12G33456789' } })
    expect(champ.className).not.toContain('fa-err')
    creer(fenetre)
    await waitFor(() => expect(onCreee).toHaveBeenCalled())
    expect(corps(fetchMock)).toMatchObject({ financement: 'FRANCE_TRAVAIL', numero_engagement: '41C12G33456789', numero_dossier_cpf: '',
      structure: { raison_sociale: 'France Travail DR Auvergne-Rhône-Alpes', siret: '13000548119820' } })
  })

  it('France Travail : structure incomplète ; CPF : n° de dossier obligatoire', async () => {
    const { fenetre, fetchMock, onCreee } = await ouvrirCreation()
    choisir(fenetre, 'France Travail')
    fireEvent.change(within(fenetre).getByLabelText('SIRET de la structure'), { target: { value: '123' } })
    fireEvent.change(within(fenetre).getByLabelText('N° de convention / d’engagement'), { target: { value: '41C12G33456789' } })
    creer(fenetre)
    expect(await screen.findByText('Complétez la structure France Travail et son SIRET')).toBeTruthy()
    expect(within(fenetre).getByLabelText('SIRET de la structure').className).toContain('fa-err')
    choisir(fenetre, 'CPF')
    creer(fenetre)
    expect(await screen.findByText('Indiquez le n° de dossier CPF')).toBeTruthy()
    fireEvent.change(within(fenetre).getByLabelText('N° de dossier CPF'), { target: { value: ' 7 0123 4567 8901 ' } })
    creer(fenetre)
    await waitFor(() => expect(onCreee).toHaveBeenCalled())
    expect(corps(fetchMock)).toMatchObject({ financement: 'CPF', numero_dossier_cpf: '7 0123 4567 8901', structure: null })
  })

  it('erreur du serveur sur la structure : affichée sous le champ', async () => {
    const message = 'Complétez la structure France Travail et son SIRET.'
    const { fenetre } = await ouvrirCreation({
      creation: () => ok({ code: 'DONNEES_INVALIDES', erreurs: [{ champ: 'structure', message }] }, 400) })
    choisir(fenetre, 'France Travail')
    fireEvent.change(within(fenetre).getByLabelText('N° de convention / d’engagement'), { target: { value: '41C12G33456789' } })
    creer(fenetre)
    expect((await within(fenetre).findAllByText(message)).length).toBeGreaterThan(0)
  })

  it('valeurs de départ, brouillon repris, corps d’un paiement personnel', () => {
    const initial = formulaireInitial(PREP, NADIA)
    expect([initial.financement, initial.structure.siret]).toEqual(['PERSONNEL', '13000548119820'])
    expect(corpsFacture(NADIA, initial)).toMatchObject({ financement: 'PERSONNEL', structure: null, numero_engagement: '' })
    const brouillon = { client: { type: 'PARTICULIER', id: 13 }, date_debut: '2026-12-07', date_fin: '2026-12-08', duree_prevue_heures: '14',
      prix_unitaire_ht: '1050.00', numero_convention: '', financeur: '', delai_paiement: '30', adresse: null, financement: 'CPF',
      numero_dossier_cpf: 'CPF-1', numero_engagement: '', structure: null,
      lignes: [{ apprenant: 13, heures_realisees: '12.5', numero_dossier_opco: '', montant_ht: '1050.00' }] }
    const repris = formulaireBrouillon(PREP, NADIA, brouillon)
    expect([repris.financement, repris.dossierCpf, repris.structure.raison_sociale]).toEqual(['CPF', 'CPF-1', 'France Travail DR Auvergne-Rhône-Alpes'])
    expect(formulaireBrouillon(PREP, NADIA, { ...brouillon, financement: undefined }).financement).toBe('PERSONNEL')
  })
})

describe('liste, statut et paiement (SCRUM-291)', () => {
  const base = { client_nom: 'France Travail DR', reste_ttc: '1050.00', montant_ttc: '1050.00', date_echeance: '2027-01-24',
    date_envoi: '2026-12-25', date_relance: null }

  it('statuts : à déposer, déposée sur Chorus Pro, déclarée sur EDOF ; en retard : « Encaisser » au lieu de « Relancer »', () => {
    expect(statutFacture({ ...base, etat: 'CREEE', type_client: 'FRANCE_TRAVAIL' }).precision).toBe('à déposer sur Chorus Pro')
    expect(statutFacture({ ...base, etat: 'CREEE', type_client: 'CPF' }).precision).toBe('à déclarer sur EDOF')
    expect(statutFacture({ ...base, etat: 'ENVOYEE', type_client: 'FRANCE_TRAVAIL', mode_envoi: 'CHORUS_PRO' }).precision)
      .toBe('déposée sur Chorus Pro le 25/12/2026 · échéance 24/01/2027')
    expect(statutFacture({ ...base, etat: 'ENVOYEE', type_client: 'CPF', mode_envoi: 'EDOF' }).precision)
      .toBe('déclarée sur EDOF le 25/12/2026 · échéance 24/01/2027')
    expect(statutFacture({ ...base, etat: 'ENVOYEE', type_client: 'PARTICULIER', mode_envoi: 'EMAIL' }).precision).toBe('échéance 24/01/2027')
    expect(actionFacture({ ...base, etat: 'EN_RETARD', type_client: 'CPF' }).action).toBe('encaisser')
    expect(actionFacture({ ...base, etat: 'EN_RETARD', type_client: 'PARTICULIER' }).action).toBe('relancer')
  })

  it('« Enregistrer un paiement » : moyen proposé France Travail ou CPF', () => {
    const { unmount } = render(<FenetrePaiement facture={{ ...base, id: 1, numero: 'FAC-1', type_client: 'FRANCE_TRAVAIL' }}
                                                onFermer={vi.fn()} onEnregistre={vi.fn()} />)
    expect(screen.getByLabelText('Moyen de paiement').value).toBe('FRANCE_TRAVAIL')
    unmount()
    render(<FenetrePaiement facture={{ ...base, id: 1, numero: 'FAC-1', type_client: 'CPF' }} onFermer={vi.fn()} onEnregistre={vi.fn()} />)
    expect(screen.getByLabelText('Moyen de paiement').value).toBe('CPF')
  })
})

// ---- Onglet : menus, pied de la fenêtre, fenêtres de dépôt ----

const facture = (id, typeClient, extra = {}) => ({
  id, numero: null, type_client: typeClient, client_nom: typeClient === 'CPF' ? 'Caisse des Dépôts (Mon Compte Formation)' : 'France Travail DR',
  salaries: ['Nadia Haddad'], montant_ht: '1050.00', montant_ttc: '1050.00', reste_ttc: '1050.00', etat: 'CREEE', date_envoi: null,
  date_echeance: null, date_dernier_paiement: null, date_relance: null, subrogation: false, reste_a_charge: false, pour_le_compte_de: '',
  facture_liee: null, mode_envoi: 'EMAIL', ...extra,
})
const CHORUS = {
  mode: 'CHORUS_PRO', blocages: [], numero_prevu: 'FAC-2026-0004', opco: 'France Travail DR', pour_le_compte_de: '', montant_ttc: '1050.00',
  salaries: [{ nom: 'Nadia Haddad', dossier: '' }], portail_url: 'https://chorus-pro.gouv.fr',
  structure: { raison_sociale: 'France Travail DR', siret: '13000548119820' }, numero_engagement: '41C12G33456789',
  pieces: [{ nom: 'Facture FAC-2026-0004.pdf', url: '/factures/1/pdf/' },
    { nom: 'États de présence signés par l’apprenant.pdf', url: '/factures/1/depot/presences/' },
    { nom: 'Bilan de fin de formation.pdf', url: null }],
}
const EDOF = {
  mode: 'EDOF', blocages: [], numero_prevu: 'FAC-2026-0004', opco: 'Caisse des Dépôts', pour_le_compte_de: '', montant_ttc: '1050.00',
  salaries: [{ nom: 'Nadia Haddad', dossier: '' }], portail_url: 'https://www.of.moncompteformation.gouv.fr',
  numero_dossier_cpf: '7 0123 4567 8901', heures_realisees: '12.50', duree_prevue_heures: '14.00',
  pieces: [{ nom: 'Certificat de réalisation · Nadia Haddad.pdf', url: '/factures/2/depot/certificats/13/' }],
}

async function ouvrirOnglet({ factures, depot }) {
  let liste = factures
  const fetchMock = vi.fn(async (url, options = {}) => {
    const id = Number(url.match(/\/factures\/(\d+)\//)?.[1])
    if (url.endsWith('/depot/') && options.method === 'POST') {
      liste = liste.map((f) => (f.id === id ? { ...f, etat: 'ENVOYEE', numero: 'FAC-2026-0004', date_envoi: '2026-12-25',
        date_echeance: '2027-01-24', mode_envoi: f.type_client === 'CPF' ? 'EDOF' : 'CHORUS_PRO' } : f))
      return ok({ numero: 'FAC-2026-0004' })
    }
    if (url.endsWith('/depot/')) return ok(depot)
    if (/\/factures\/\d+\/$/.test(url)) {
      return ok({ ...liste.find((f) => f.id === id), statut: 'CREEE', total_tva: '0.00', lignes: [], paiements: [], apercu_html: '<p>F</p>' })
    }
    return ok({ affichage_montants: 'TTC', exonere_tva: true, session_annulee: false, emargement_cloture: true,
      a_facturer: { montant_ht: '0.00', montant_ttc: '0.00', nombre_apprenants: 0 },
      en_attente: { montant_ttc: '0.00', montant_retard_ttc: '0.00' }, encaisse: { montant_ttc: '0.00', pourcentage: null }, factures: liste })
  })
  vi.stubGlobal('fetch', fetchMock)
  const routeur = createMemoryRouter([{ path: '/', element: <ToastProvider><OngletFacturation session={{ id: 5 }} /></ToastProvider> }])
  render(<RouterProvider router={routeur} />)
  await screen.findAllByRole('row')
  return fetchMock
}
const menu = (client) => {
  fireEvent.click(screen.getByRole('button', { name: `Autres actions pour la facture de ${client}` }))
  return screen.getAllByRole('menuitem').map((m) => m.textContent)
}

describe('menus, pied et fenêtres de dépôt (SCRUM-291)', () => {
  it('menu ⋯ d’une facture « Créée » : Chorus Pro ou EDOF à la place de l’e-mail ; lignes de la liste', async () => {
    await ouvrirOnglet({ factures: [facture(1, 'FRANCE_TRAVAIL'), facture(2, 'CPF')], depot: CHORUS })
    expect(screen.getByText('Particulier · France Travail')).toBeTruthy()
    expect(screen.getByText('Particulier · CPF')).toBeTruthy()
    expect(screen.getByText('à déposer sur Chorus Pro')).toBeTruthy()
    expect(menu('France Travail DR')).toEqual(['⇪ Déposer sur Chorus Pro', 'Modifier', 'Supprimer le brouillon'])
    fireEvent.mouseDown(document.body)
    expect(menu('Caisse des Dépôts (Mon Compte Formation)')).toEqual(['✓ Déclarer la réalisation sur EDOF', 'Modifier', 'Supprimer le brouillon'])
  })

  it('pied de la fenêtre de la facture : « Déposer sur Chorus Pro » ouvre la fenêtre de dépôt', async () => {
    await ouvrirOnglet({ factures: [facture(1, 'FRANCE_TRAVAIL')], depot: CHORUS })
    fireEvent.click(screen.getByRole('button', { name: 'Créée : ouvrir la facture de France Travail DR' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Facture (brouillon)' })
    expect(within(fenetre).queryByRole('button', { name: '✉ Envoyer par e-mail' })).toBeNull()
    fireEvent.click(within(fenetre).getByRole('button', { name: '⇪ Déposer sur Chorus Pro' }))
    expect(await screen.findByRole('dialog', { name: 'Déposer sur Chorus Pro' })).toBeTruthy()
  })

  it('« Déposer sur Chorus Pro » : rappel, pièces, lien, n° de dépôt, toast et statut de la ligne', async () => {
    const fetchMock = await ouvrirOnglet({ factures: [facture(1, 'FRANCE_TRAVAIL')], depot: CHORUS })
    menu('France Travail DR')
    fireEvent.click(screen.getByRole('menuitem', { name: '⇪ Déposer sur Chorus Pro' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Déposer sur Chorus Pro' })
    await within(fenetre).findByText('1. Téléchargez les pièces à déposer')
    expect(within(fenetre).getByText(/Le logiciel n’est pas relié à Chorus Pro/).closest('p').textContent).toBe('ℹ Le logiciel n’est pas '
      + 'relié à Chorus Pro : déposez la facture vous-même sur le site, puis revenez cliquer sur « J’ai déposé la facture ».')
    expect(within(fenetre).getByLabelText('Structure France Travail').value).toBe('France Travail DR · SIRET 13000548119820')
    expect(within(fenetre).getByLabelText('N° d’engagement').value).toBe('41C12G33456789')
    expect(within(fenetre).getByText('Facture FAC-2026-0004 · Nadia Haddad')).toBeTruthy()
    expect(within(fenetre).getByText('non disponible')).toBeTruthy()  // bilan pas encore généré
    expect(within(fenetre).getByRole('button', { name: 'Télécharger États de présence signés par l’apprenant.pdf' })).toBeTruthy()
    const lien = within(fenetre).getByRole('link', { name: '↗ Ouvrir Chorus Pro' })
    expect([lien.getAttribute('href'), lien.getAttribute('target'), lien.getAttribute('rel')])
      .toEqual(['https://chorus-pro.gouv.fr', '_blank', 'noopener noreferrer'])
    expect(within(fenetre).getByText('2. Déposez-les sur Chorus Pro')).toBeTruthy()
    const numero = within(fenetre).getByLabelText(/3\. N° de dépôt/)
    expect(numero.placeholder).toBe('ex. 2026-FT-0045812')
    fireEvent.change(numero, { target: { value: '2026-FT-0045812' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: '✓ J’ai déposé la facture' }))
    expect(await screen.findByText('Facture FAC-2026-0004 déposée sur Chorus Pro')).toBeTruthy()
    const appel = fetchMock.mock.calls.find(([u, o]) => u.endsWith('/depot/') && o?.method === 'POST')
    expect(JSON.parse(appel[1].body)).toEqual({ numero_depot: '2026-FT-0045812' })
    expect(await screen.findByText('déposée sur Chorus Pro le 25/12/2026 · échéance 24/01/2027')).toBeTruthy()
  })

  it('« Déclarer la réalisation sur EDOF » : rappel, pièce, lien, toast et statut de la ligne', async () => {
    await ouvrirOnglet({ factures: [facture(2, 'CPF')], depot: EDOF })
    menu('Caisse des Dépôts (Mon Compte Formation)')
    fireEvent.click(screen.getByRole('menuitem', { name: '✓ Déclarer la réalisation sur EDOF' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Déclarer la réalisation sur EDOF' })
    await within(fenetre).findByText('1. Téléchargez la pièce à joindre')
    expect(within(fenetre).getByText(/Avec le CPF, il n’y a pas de facture/).closest('p').textContent).toBe('ℹ Avec le CPF, il n’y a pas '
      + 'de facture à envoyer à l’apprenant. Le logiciel n’est pas relié à EDOF : déclarez vous-même le « service fait » sur votre espace '
      + 'EDOF, puis revenez cliquer sur « J’ai déclaré la réalisation ». La Caisse des Dépôts vous paiera ensuite.')
    expect(within(fenetre).getByLabelText('Dossier CPF').value).toBe('7 0123 4567 8901')
    expect(within(fenetre).getByLabelText('Heures réalisées').value).toBe('12,5 h sur 14 h')
    expect(within(fenetre).getByText('Montant déclaré')).toBeTruthy()
    expect(within(fenetre).getByText('Certificat de réalisation · Nadia Haddad.pdf')).toBeTruthy()
    expect(within(fenetre).getByRole('link', { name: '↗ Ouvrir EDOF' }).getAttribute('href')).toBe('https://www.of.moncompteformation.gouv.fr')
    expect(within(fenetre).getByText('2. Déclarez sur EDOF')).toBeTruthy()
    expect(within(fenetre).getByLabelText(/3\. N° de déclaration/)).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: '✓ J’ai déclaré la réalisation' }))
    expect(await screen.findByText('Réalisation déclarée sur EDOF · facture FAC-2026-0004')).toBeTruthy()
    expect(await screen.findByText('déclarée sur EDOF le 25/12/2026 · échéance 24/01/2027')).toBeTruthy()
  })
})
