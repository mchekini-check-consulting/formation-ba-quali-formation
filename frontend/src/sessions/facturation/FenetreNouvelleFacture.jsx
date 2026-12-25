import { useEffect, useState } from 'react'
import ErreurChargement from '../../components/ErreurChargement'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/toastContext'
import {
  cleClient, clientDuBrouillon, COORDONNEES_OPCO, corpsFacture, creerFacture, dateEcheance, DELAIS, dossierManquant,
  DOSSIER_CPF, ENGAGEMENT_COURT, FRANCE_TRAVAIL, STRUCTURE_INCOMPLETE,
  erreursFormulaire, euros, formulaireBrouillon, formulaireInitial, heuresNonSuivies, libelleClient, lignesFacturees,
  modifierFacture, nombre, partage, partOpco, partTropElevee, particulierDe, preparationFacture, subrogation, totalFacture,
} from './serviceFacturationSession'

const rien = () => {}

// Toast d'un formulaire incomplet : adresse du particulier, coordonnées de l'OPCO, OPCO qui paie, salariés
function premiereErreur(controles) {
  if (controles.adresse) return 'Indiquez l’adresse de l’apprenant'
  if (Object.values(controles).includes(COORDONNEES_OPCO)) return 'Complétez les coordonnées de l’OPCO'
  // SCRUM-291 : le message du champ, sans le point final
  const financement = [STRUCTURE_INCOMPLETE, ENGAGEMENT_COURT, DOSSIER_CPF].find((m) => Object.values(controles).includes(m))
  if (financement) return financement.slice(0, -1)
  return controles.financeur || controles.lignes
}

// SCRUM-291 : nom, dans les erreurs, des champs de la fenêtre
const CHAMPS_SERVEUR = { engagement: 'numero_engagement', dossierCpf: 'numero_dossier_cpf' }

// SCRUM-301 : quand l'OPCO change, sa raison sociale suit tant qu'elle n'a pas été saisie autrement
function opcoSuivant(form, valeurs) {
  if (!('financeur' in valeurs) || ![form.financeur, ''].includes(form.opco.raison_sociale.trim())) return form.opco
  return { ...form.opco, raison_sociale: valeurs.financeur }
}
// Heures saisies : entre 0 et la durée prévue (on ne peut pas la dépasser)
const borner = (valeur, duree) => Math.min(Math.max(nombre(valeur) || 0, 0), duree)

// Message sous un champ : orange pour une erreur ou un avertissement, gris sinon ; relié au champ par aria-describedby
function Aide({ id, erreur, children }) {
  if (erreur) return <span className="fa-avert" id={id}>{erreur}</span>
  return children ? <span className="fa-aide" id={id}>{children}</span> : null
}

// Un champ avec son libellé, son aide ou son erreur, et éventuellement une unité à droite (h, €)
function Champ({ id, libelle, valeur, onChange = rien, erreur, aide, suffixe, ...attributs }) {
  const decrit = erreur || aide ? `${id}-aide` : undefined
  const saisie = (
    <input id={id} className={`inp${erreur ? ' fa-err' : ''}`} value={valeur} onChange={(e) => onChange(e.target.value)}
           aria-invalid={erreur ? true : undefined} aria-describedby={decrit} {...attributs} />
  )
  return (
    <div className="fa-champ">
      <label htmlFor={id}>{libelle}</label>
      {suffixe ? <span className="fa-suffixe">{saisie}<span aria-hidden="true">{suffixe}</span></span> : saisie}
      <Aide id={`${id}-aide`} erreur={erreur}>{aide}</Aide>
    </div>
  )
}

// « 1,5 h non suivies : l’OPCO peut ne rembourser que … » (entreprise) ; « … : le financeur peut ne payer que … » (particulier)
const messageHeures = (form, ligne, qui) => {
  const manque = heuresNonSuivies(form.duree, ligne.heures)
  return manque && `${manque} non suivies : ${qui} que les heures réalisées. Vérifiez le montant.`
}

// Dossier OPCO d'un salarié : connu (lecture seule) ou à saisir (orange s'il manque)
function DossierOpco({ ligne, form, onLigne }) {
  const manque = dossierManquant(form, ligne)
  if (ligne.dossierConnu && !manque) {
    return <span className="fa-dossier"><small>Dossier {form.financeur || 'OPCO'}</small><span>{ligne.dossier}</span></span>
  }
  return (
    <span className="fa-dossier">
      <input className={`inp${manque ? ' fa-err' : ''}`} value={ligne.dossier} placeholder={`N° de dossier ${form.financeur || 'OPCO'}`}
             aria-label={`N° de dossier OPCO de ${ligne.nom}`} onChange={(e) => onLigne({ dossier: e.target.value })} />
    </span>
  )
}

// Une ligne de salarié : case, nom, heures réalisées, dossier OPCO, montant ; avertissement des heures non suivies
function LigneSalarie({ ligne, form, erreurs, onLigne }) {
  const manque = dossierManquant(form, ligne)
  const cle = `lignes.${ligne.id}`
  const erreur = erreurs[`${cle}.numero_dossier_opco`] || erreurs[`${cle}.montant_ht`] || erreurs[`${cle}.heures_realisees`]
  const avert = messageHeures(form, ligne, 'l’OPCO peut ne rembourser')
  return (
    <li className={`fa-salarie${ligne.coche && !manque ? '' : ' off'}`}>
      <div className="fa-salarie-ligne">
        <input type="checkbox" checked={ligne.coche && !manque} disabled={manque} aria-label={`Facturer ${ligne.nom}`}
               onChange={(e) => onLigne({ coche: e.target.checked })} />
        <span className="fa-salarie-nom"><b>{ligne.nom}</b>
          <span className="fa-heures">
            <input className="inp" type="number" min="0" max={form.duree} step="0.25" value={ligne.heures}
                   aria-label={`Heures réalisées par ${ligne.nom}`} onChange={(e) => onLigne({ heures: borner(e.target.value, form.duree) })} />
            <small>h réalisées sur {form.duree} h</small>
          </span>
        </span>
        <DossierOpco ligne={ligne} form={form} onLigne={onLigne} />
        <span className="fa-suffixe fa-montant-ligne">
          <input className="inp" inputMode="decimal" value={ligne.montant} aria-label={`Montant de ${ligne.nom}`}
                 onChange={(e) => onLigne({ montant: e.target.value, modifie: true })} />
          <span aria-hidden="true">€</span>
        </span>
      </div>
      {avert && <p className="fa-avert">{avert}</p>}
      {erreur && <p className="fa-avert">{erreur}</p>}
    </li>
  )
}

// Entreprise : salariés à facturer (une seule facture), avertissement des dossiers manquants
function Salaries({ client, form, erreurs, onLigne }) {
  return (
    <div className="fa-champ">
      <span className="fa-libelle">Salariés à facturer <small>(une seule facture pour {client.nom})</small></span>
      <ul className="fa-salaries">
        {form.lignes.map((l) => <LigneSalarie key={l.id} ligne={l} form={form} erreurs={erreurs} onLigne={onLigne(l.id)} />)}
      </ul>
      {form.lignes.some((l) => dossierManquant(form, l)) && (
        <p className="fa-avert">⚠ Complétez le n° de dossier OPCO pour pouvoir cocher ce salarié.</p>
      )}
      {erreurs.lignes && <p className="fa-avert">{erreurs.lignes}</p>}
    </div>
  )
}

// Particulier : apprenant (lecture seule), heures réalisées sur la durée, montant HT
function Particulier({ form, onLigne }) {
  const ligne = form.lignes[0]
  const avert = messageHeures(form, ligne, 'le financeur peut ne payer')
  const changer = onLigne(ligne.id)
  return (
    <>
      <div className="fa-colonnes">
        <Champ id="fa-apprenant" libelle="Apprenant" valeur={ligne.nom} readOnly />
        <Champ id="fa-heures" libelle={`Heures réalisées sur ${form.duree} h`} type="number" min="0" max={form.duree} step="0.25"
               valeur={ligne.heures} suffixe="h" onChange={(v) => changer({ heures: borner(v, form.duree) })} />
        <Champ id="fa-montant" libelle="Montant HT" inputMode="decimal" valeur={ligne.montant} suffixe="€"
               onChange={(v) => changer({ montant: v, modifie: true })} />
      </div>
      {avert && <p className="fa-avert">{avert}</p>}
    </>
  )
}

// Adresse de l'apprenant (particulier) : obligatoire, enregistrée dans sa fiche
function AdresseApprenant({ form, erreur, onChange }) {
  const champs = [['adresse', 'Adresse (n° et rue)', 'ex. 3 place Bellecour'], ['code_postal', 'Code postal', 'ex. 69002'],
    ['ville', 'Ville', 'ex. Lyon']]
  return (
    <div className="fa-champ">
      <span className="fa-libelle">Adresse de l’apprenant *</span>
      <div className="fa-adresse">
        {champs.map(([nom, libelle, exemple]) => (
          <input key={nom} className={`inp${erreur ? ' fa-err' : ''}`} aria-label={libelle} placeholder={exemple}
                 value={form.adresse[nom]} aria-invalid={erreur ? true : undefined} aria-describedby="fa-adresse-aide"
                 onChange={(e) => onChange({ ...form.adresse, [nom]: e.target.value })} />
        ))}
      </div>
      <Aide id="fa-adresse-aide" erreur={erreur}>Obligatoire sur la facture · enregistrée dans la fiche de l’apprenant</Aide>
    </div>
  )
}

// SCRUM-291 : « Financement » d'un particulier : paiement personnel (adresse et contrat), CPF (déclaré sur EDOF) ou
// France Travail (déposé sur Chorus Pro) ; un seul choix, en cartes cliquables (boutons radio)
const FINANCEMENTS = (nom) => [['PERSONNEL', 'Paiement personnel', `facturé à ${nom}`], ['CPF', 'CPF', 'déclaré sur EDOF'],
  [FRANCE_TRAVAIL, 'France Travail', 'déposé sur Chorus Pro']]

function FranceTravail({ form, erreurs, onChange }) {
  const structure = (champ) => (v) => onChange({ structure: { ...form.structure, [champ]: v } })
  return (
    <>
      <div className="fa-colonnes">
        <div className="fa-champ-pile">
          <Champ id="fa-ft-structure" libelle="Structure France Travail" valeur={form.structure.raison_sociale}
                 erreur={erreurs.structure && !form.structure.raison_sociale.trim() ? erreurs.structure : null}
                 onChange={structure('raison_sociale')} />
          <Champ id="fa-ft-siret" libelle="SIRET de la structure" valeur={form.structure.siret} erreur={erreurs.structure}
                 aide="Gardés pour les prochaines factures" onChange={structure('siret')} />
        </div>
        <Champ id="fa-ft-engagement" libelle="N° de convention / d’engagement" valeur={form.engagement}
               placeholder="ex. 41C12G33456789" erreur={erreurs.numero_engagement}
               aide="12 caractères minimum, sinon Chorus Pro rejette la facture" onChange={(v) => onChange({ engagement: v })} />
      </div>
      <p className="fa-info-depot">ℹ <span>Pas d’e-mail : <b>vous déposerez la facture vous-même sur Chorus Pro</b> (site de
        l’État pour les factures au secteur public), avec les états de présence signés et le bilan de fin de formation.</span></p>
    </>
  )
}

function Cpf({ form, erreurs, onChange }) {
  return (
    <>
      <div className="fa-colonnes">
        <Champ id="fa-cpf-payeur" libelle="Payé par" valeur="Caisse des Dépôts (Mon Compte Formation)" readOnly />
        <Champ id="fa-cpf-dossier" libelle="N° de dossier CPF" valeur={form.dossierCpf} placeholder="ex. 7 0123 4567 8901"
               erreur={erreurs.numero_dossier_cpf} onChange={(v) => onChange({ dossierCpf: v })} />
      </div>
      <p className="fa-info-depot">ℹ <span>Avec le CPF, <b>aucune facture n’est envoyée</b> à l’apprenant : <b>vous déclarerez
        vous-même la réalisation sur EDOF</b> (votre espace sur Mon Compte Formation), puis la Caisse des Dépôts paie l’organisme.</span></p>
    </>
  )
}

function Financement({ client, form, erreurs, onChange }) {
  return (
    <>
      <fieldset className="fa-qui">
        <legend className="fa-libelle">Financement</legend>
        <div className="fa-qui-choix fa-financements">
          {FINANCEMENTS(client.nom).map(([valeur, titre, detail]) => (
            <label key={valeur} className={`fa-qui-option${form.financement === valeur ? ' on' : ''}`}>
              <input type="radio" name="fa-financement" value={valeur} checked={form.financement === valeur}
                     onChange={() => onChange({ financement: valeur })} />
              <span><b>{titre}</b><small>{detail}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      {form.financement === FRANCE_TRAVAIL && <FranceTravail form={form} erreurs={erreurs} onChange={onChange} />}
      {form.financement === 'CPF' && <Cpf form={form} erreurs={erreurs} onChange={onChange} />}
    </>
  )
}

// N° de convention (ou de contrat) et financeur ; message orange si aucun document n'a été généré
function Convention({ client, form, opcos, erreurs, onChange }) {
  const entreprise = client.type === 'ENTREPRISE'
  const repris = entreprise ? 'Repris de la convention générée pour cette session' : 'Repris du contrat généré pour cette session'
  const absent = entreprise ? 'Aucune convention générée pour cette entreprise dans cette session.'
    : 'Aucun contrat généré pour cet apprenant dans cette session.'
  return (
    <>
      <div className="fa-colonnes">
        <Champ id="fa-convention" libelle={entreprise ? 'N° de convention' : 'N° de contrat de formation'} valeur={form.convention}
               onChange={(v) => onChange({ convention: v })} aide={client.numero_convention ? repris : null} />
        {entreprise && (
          <div className="fa-champ">
            <label htmlFor="fa-financeur">Financeur</label>
            <select id="fa-financeur" className={`inp${erreurs.financeur ? ' fa-err' : ''}`} value={form.financeur}
                    aria-describedby="fa-financeur-aide" onChange={(e) => onChange({ financeur: e.target.value })}>
              <option value="">—</option>
              {opcos.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
            <Aide id="fa-financeur-aide" erreur={erreurs.financeur}>Enregistré dans la fiche de l’entreprise</Aide>
          </div>
        )}
      </div>
      {!client.numero_convention && <p className="fa-avert">{absent}</p>}
    </>
  )
}

// SCRUM-301 : « Qui paie ? » : l'entreprise (par défaut) ou l'OPCO directement (subrogation), avec ses coordonnées
const QUI_PAIE = [['ENTREPRISE', 'L’entreprise', 'elle se fait rembourser par son OPCO'],
  ['OPCO', 'L’OPCO directement', 'subrogation : l’OPCO paie l’organisme']]
const CHAMPS_OPCO = [['raison_sociale', 'Raison sociale de l’OPCO *', ''], ['siret', 'SIRET de l’OPCO *', '14 chiffres'],
  ['adresse', 'Adresse de l’OPCO *', 'ex. 12 rue …, 75000 Paris'], ['email', 'E-mail de facturation de l’OPCO', '']]

function QuiPaie({ form, erreurs, onChange, onOpco }) {
  return (
    <>
      <fieldset className="fa-qui">
        <legend className="fa-libelle">Qui paie ?</legend>
        <div className="fa-qui-choix">
          {QUI_PAIE.map(([valeur, titre, detail]) => (
            <label key={valeur} className={`fa-qui-option${form.qui === valeur ? ' on' : ''}`}>
              <input type="radio" name="fa-qui" value={valeur} checked={form.qui === valeur} onChange={() => onChange({ qui: valeur })} />
              <span><b>{titre}</b><small>{detail}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      {form.qui === 'OPCO' && (
        <div className="fa-colonnes">
          {CHAMPS_OPCO.map(([champ, libelle, exemple]) => (
            <Champ key={champ} id={`fa-opco-${champ}`} libelle={libelle} valeur={form.opco[champ]} placeholder={exemple || undefined}
                   erreur={erreurs[`opco.${champ}`]} onChange={(v) => onOpco(champ, v)}
                   aide={champ === 'email' ? 'Gardés pour cet OPCO et pré-remplis la fois suivante' : null} />
          ))}
        </div>
      )}
    </>
  )
}

// SCRUM-301 : montant pris en charge par l'OPCO pour chaque salarié coché (jamais plus que son montant), et le partage
function PriseEnCharge({ form, erreurs, onPart }) {
  const lignes = lignesFacturees(form, true)
  if (!lignes.length) return null
  const nomOpco = form.opco.raison_sociale.trim() || 'l’OPCO'
  const entreprise = form.entrepriseNom
  const { opco, reste } = partage(form, true)
  return (
    <div className="fa-champ">
      <span className="fa-libelle">Montant pris en charge par {nomOpco} <small>(repris de l’accord de prise en charge)</small></span>
      <ul className="fa-salaries">
        {lignes.map((l) => (
          <li key={l.id} className="fa-salarie">
            <div className="fa-pec-ligne">
              <span className="fa-salarie-nom"><b>{l.nom}</b><small>dossier {l.dossier || '—'} · sur {euros(nombre(l.montant) || 0)}</small></span>
              <span className="fa-suffixe fa-montant-ligne">
                <input className="inp" inputMode="decimal" value={l.pec ?? l.montant} aria-label={`Montant pris en charge pour ${l.nom}`}
                       onChange={(e) => onPart(l, e.target.value)} />
                <span aria-hidden="true">€</span>
              </span>
            </div>
            {erreurs[`lignes.${l.id}.montant_pris_en_charge`] && (
              <p className="fa-avert">{erreurs[`lignes.${l.id}.montant_pris_en_charge`]}</p>
            )}
          </li>
        ))}
      </ul>
      <p className="fa-partage" aria-live="polite">
        {reste > 0.004
          ? <>Reste à charge de {entreprise} : <b>{euros(reste)}</b>. <b>Deux factures liées</b> seront créées : {euros(opco)} à {nomOpco} et {euros(reste)} à {entreprise}.</>
          : <>{nomOpco} prend tout en charge : <b>une seule facture</b>, adressée à {nomOpco} « pour le compte de » {entreprise}.</>}
      </p>
    </div>
  )
}

// Échéance, date indicative et total à facturer
function Pied({ form, entreprise, exonere, onChange }) {
  const n = lignesFacturees(form, entreprise).length
  return (
    <>
      <div className="fa-colonnes">
        <div className="fa-champ">
          <label htmlFor="fa-delai">Échéance</label>
          <select id="fa-delai" className="inp" value={form.delai} onChange={(e) => onChange({ delai: e.target.value })}>
            {DELAIS.map(([valeur, texte]) => <option key={valeur} value={valeur}>{texte}</option>)}
          </select>
        </div>
        <Champ id="fa-echeance" libelle="Date d’échéance" valeur={dateEcheance(form.delai)} readOnly />
      </div>
      <div className="fa-total">
        <span>Total à facturer <small>({exonere ? 'TVA exonérée' : 'HT'})</small>
          {entreprise && <small className="fa-total-nombre">{n} salarié{n > 1 ? 's' : ''} sur la facture</small>}
        </span>
        <b>{euros(totalFacture(form, entreprise))}</b>
      </div>
      <p className="fa-auto">✓ Les mentions obligatoires, la convention, l’émargement et le certificat de réalisation
        {entreprise ? ' de chaque salarié' : ''} sont ajoutés automatiquement.</p>
    </>
  )
}

// « Facturer un salarié à titre personnel » : directement s'il n'y a qu'un salarié, sinon choix du salarié
function TitrePersonnel({ client, onChoisir }) {
  const [choix, setChoix] = useState(false)
  if (!choix) {
    return (
      <button type="button" className="fa-lien" onClick={() => (client.salaries.length === 1 ? onChoisir(client.salaries[0]) : setChoix(true))}>
        Facturer un salarié à titre personnel
      </button>
    )
  }
  return (
    <div className="fa-champ">
      <label htmlFor="fa-perso">Salarié à facturer à titre personnel</label>
      <select id="fa-perso" className="inp" defaultValue="" onChange={(e) => onChoisir(client.salaries.find((s) => String(s.id) === e.target.value))}>
        <option value="" disabled>Choisir un salarié</option>
        {client.salaries.map((s) => <option key={s.id} value={s.id}>{s.nom}</option>)}
      </select>
    </div>
  )
}

// Contenu de la fenêtre, une fois les valeurs pré-remplies chargées
function Formulaire({ prep, client, clientChoisi, perso, form, erreurs, actions, modification }) {
  const entreprise = client.type === 'ENTREPRISE'
  const { changer, changerLigne, changerPrix, choisirClient, setPerso, changerOpco, changerPart } = actions
  const personnel = !entreprise && form.financement === 'PERSONNEL'
  return (
    <div className="fa-corps">
      <div className="fa-champ">
        <label htmlFor="fa-client">Client</label>
        {/* SCRUM-293 : le client d'un brouillon ne change pas (pour changer de client, on supprime le brouillon) */}
        <select id="fa-client" className="inp" value={perso ? '' : cleClient(clientChoisi)} disabled={modification}
                onChange={(e) => choisirClient(e.target.value)}>
          {perso && <option value="">{perso.nom} · à titre personnel</option>}
          {prep.clients.map((c) => <option key={cleClient(c)} value={cleClient(c)}>{libelleClient(c)}</option>)}
        </select>
      </div>
      <div className="fa-colonnes">
        <Champ id="fa-debut" libelle="Début de la formation" type="date" valeur={form.debut} onChange={(v) => changer({ debut: v })} />
        <Champ id="fa-fin" libelle="Fin de la formation" type="date" valeur={form.fin} erreur={erreurs.date_fin}
               onChange={(v) => changer({ fin: v })} />
        <Champ id="fa-duree" libelle="Durée prévue (h)" type="number" min="0" step="0.5" valeur={form.duree} suffixe="h"
               erreur={erreurs.duree_prevue_heures} onChange={(v) => changer({ duree: Math.max(nombre(v) || 0, 0) })} />
        <Champ id="fa-prix" libelle="Prix de la formation HT par apprenant" inputMode="decimal" valeur={form.prix} suffixe="€"
               erreur={erreurs.prix_unitaire_ht} aide="Repris de la formation (Tarif et financement). Pas de prix horaire."
               onChange={changerPrix} />
      </div>
      {entreprise ? (
        <div className="fa-colonnes">
          <Champ id="fa-adresse-facturation" libelle="Adresse de facturation" valeur={client.adresse} readOnly />
          <Champ id="fa-siren" libelle="SIREN" valeur={client.siren} readOnly />
        </div>
      ) : <Financement client={client} form={form} erreurs={erreurs} onChange={changer} />}
      {personnel && <AdresseApprenant form={form} erreur={erreurs.adresse} onChange={(adresse) => changer({ adresse })} />}
      {(entreprise || personnel) && <Convention client={client} form={form} opcos={prep.opcos} erreurs={erreurs} onChange={changer} />}
      {entreprise && <QuiPaie form={form} erreurs={erreurs} onChange={changer} onOpco={changerOpco} />}
      {entreprise
        ? <Salaries client={client} form={form} erreurs={erreurs} onLigne={changerLigne} />
        : <Particulier form={form} onLigne={changerLigne} />}
      {subrogation(form, entreprise) && (
        <PriseEnCharge form={{ ...form, entrepriseNom: client.nom }} erreurs={erreurs} onPart={changerPart} />
      )}
      <Pied form={form} entreprise={entreprise} exonere={prep.exonere_tva} onChange={changer} />
      {entreprise && !modification && <TitrePersonnel client={client} onChoisir={setPerso} />}
    </div>
  )
}

// SCRUM-288 : fenêtre « Nouvelle facture » (une facture par client). « Annuler » : rien n'est enregistré. « Créer la
// facture » : contrôles (adresse d'un particulier, au moins un salarié), puis création ; les erreurs du serveur
// s'affichent sous les champs, avec un toast, et la fenêtre reste ouverte.
// SCRUM-293 : `brouillon` (facture « Créée ») : même fenêtre en mode modification, pré-remplie avec ses valeurs.
export function FenetreNouvelleFacture({ sessionId, brouillon = null, onFermer, onCreee }) {
  const [prep, setPrep] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [cle, setCle] = useState(null)
  const [perso, setPerso] = useState(null) // salarié facturé à titre personnel
  const [form, setForm] = useState(null)
  const [erreurs, setErreurs] = useState({})
  const [enCours, setEnCours] = useState(false)
  const toast = useToast()

  const clientDe = (p, c) => p.clients.find((x) => cleClient(x) === c) || p.clients[0]
  // Choisir un client (ou un salarié à titre personnel) remet le reste de la fenêtre à ses valeurs de départ
  const remplir = (p, choisi) => {
    const initial = formulaireInitial(p, choisi)
    setForm({ ...initial, lignes: initial.lignes.map((l) => ({ ...l, dossierConnu: Boolean(l.dossier) })) })
    setErreurs({})
  }

  // Brouillon : son client (ou le salarié facturé à titre personnel) et ses valeurs
  const reprendre = (p) => {
    const { client: choisi, perso: salarie } = clientDuBrouillon(p, p.brouillon)
    if (salarie) setPerso(salarie)
    else setCle(cleClient(choisi))
    const valeurs = formulaireBrouillon(p, choisi, p.brouillon)
    setForm({ ...valeurs, lignes: valeurs.lignes.map((l) => ({ ...l, dossierConnu: Boolean(l.dossier) })) })
  }

  useEffect(() => {
    let actif = true
    preparationFacture(sessionId, brouillon?.id)
      .then((p) => {
        if (!actif) return
        setPrep(p)
        if (p.brouillon) reprendre(p)
        else if (p.clients.length) remplir(p, p.clients[0])
      })
      .catch((e) => { if (actif) setErreurChargement(e) })
    return () => { actif = false }
  }, [sessionId, brouillon?.id])

  const clientChoisi = prep && clientDe(prep, cle)
  const client = perso ? particulierDe(perso) : clientChoisi

  const fermer = () => { if (!enCours) onFermer() }
  const actions = {
    // Un champ corrigé perd son message d'erreur ; SCRUM-301 : l'OPCO choisi devient la raison sociale proposée
    changer: (valeurs) => {
      setForm((f) => ({ ...f, ...valeurs, opco: opcoSuivant(f, valeurs) }))
      const corriges = Object.keys(valeurs).map((champ) => CHAMPS_SERVEUR[champ] || champ)
      setErreurs((er) => Object.fromEntries(Object.entries(er).filter(([champ]) => !corriges.includes(champ))))
    },
    changerOpco: (champ, valeur) => {
      setForm((f) => ({ ...f, opco: { ...f.opco, [champ]: valeur } }))
      setErreurs((er) => Object.fromEntries(Object.entries(er).filter(([c]) => c !== `opco.${champ}`)))
    },
    // Part prise en charge : ramenée au montant du salarié si elle le dépasse (avec un toast)
    changerPart: (ligne, valeur) => {
      const trop = partTropElevee(ligne, valeur)
      if (trop) toast(`Le montant pris en charge ne peut pas dépasser ${euros(nombre(ligne.montant))}`)
      actions.changerLigne(ligne.id)({ pec: trop ? String(partOpco({ ...ligne, pec: null })) : valeur })
    },
    changerLigne: (id) => (valeurs) => {
      setForm((f) => ({ ...f, lignes: f.lignes.map((l) => (l.id === id ? { ...l, ...valeurs } : l)) }))
      setErreurs({})
    },
    // Les montants non modifiés à la main suivent le prix de la fenêtre
    changerPrix: (prix) => setForm((f) => ({ ...f, prix, lignes: f.lignes.map((l) => (l.modifie ? l : { ...l, montant: prix })) })),
    choisirClient: (valeur) => { setPerso(null); setCle(valeur); remplir(prep, clientDe(prep, valeur)) },
    setPerso: (salarie) => { setPerso(salarie); remplir(prep, particulierDe(salarie)) },
  }

  async function creer() {
    const entreprise = client.type === 'ENTREPRISE'
    const controles = erreursFormulaire(form, entreprise)
    if (Object.keys(controles).length) {
      setErreurs(controles)
      toast(premiereErreur(controles))
      return
    }
    setEnCours(true)
    try {
      const corps = corpsFacture(client, form)
      onCreee(await (brouillon ? modifierFacture(brouillon.id, corps) : creerFacture(sessionId, corps)), client.nom)
    } catch (e) {
      setErreurs(e.champs || {})
      toast(Object.values(e.champs || {})[0] || e.message)
      setEnCours(false)
    }
  }

  const pret = prep && form && client
  return (
    <Modal onFermer={fermer}>
      <dialog open className="dialog fa-fenetre" aria-modal="true" aria-labelledby="fa-fenetre-titre">
        <h2 id="fa-fenetre-titre">{brouillon ? 'Modifier la facture' : 'Nouvelle facture'}</h2>
        {erreurChargement && <ErreurChargement erreur={erreurChargement} />}
        {!erreurChargement && !prep && <p className="chargement">Chargement…</p>}
        {prep?.clients.length === 0 && <p>Tous les apprenants de la session ont déjà une facture.</p>}
        {pret && (
          <Formulaire prep={prep} client={client} clientChoisi={clientChoisi} perso={perso} form={form} erreurs={erreurs}
                      actions={actions} modification={Boolean(brouillon)} />
        )}
        <div className="foot">
          <button type="button" className="btn btn-line" disabled={enCours} onClick={fermer}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={!pret || enCours} onClick={() => { void creer() }}>
            {enCours ? 'Enregistrement…' : (brouillon ? 'Enregistrer les modifications' : 'Créer la facture')}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}
