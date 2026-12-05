import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { DocumentModele } from '../modeles/DocumentModele'
import { ConfirmerRetrait, MenuLigne, Modifications, PanneauRecherche } from './EditionFeuille'
import { FenetreHoraires } from './FenetreHoraires'
import { BoutonCloturer, CommentaireFeuille } from './Cloture'
import { LienApprenant } from './LienApprenant'
import { BoutonDepart, StatutApprenant } from './SuiviApprenant'
import { useSuiviDirect } from './useSuiviDirect'
import { MenuImporter } from './MenuImporter'
import { dateCourte, horaires, pastille } from './reglesEmargement'
import {
  ajouterApprenant, changerFormateur, chercherApprenants, chercherFormateurs, choisirModeleFeuille, cloturerDepuisCompte,
  commenterFeuille, departDepuisCompte,
  envoyerLienDepuisCompte, feuilleSession, suiviDepuisCompte,
  importerModeleFeuille, modifierHoraires, retirerApprenant,
} from './serviceEmargement'
import './emargement.css'

// Lignes des apprenants ; SCRUM-266 (RG-E44) : menu ⋯ « Retirer de la feuille » si la feuille le permet ; SCRUM-268 :
// signature de l'apprenant, statut et heure
function TableApprenants({ feuille, edition }) {
  const [aRetirer, setARetirer] = useState(null)
  const retirable = edition && feuille.modifiable?.apprenants
  return (
    <table className="em-table">
      <thead>
        <tr><th scope="col">Apprenant</th><th scope="col">Signature</th>{retirable && <th scope="col" aria-label="Actions" />}</tr>
      </thead>
      <tbody>
        {feuille.apprenants.map((a) => (aRetirer === a.id
          ? (
            <tr key={a.id}>
              <td colSpan={3}>
                <ConfirmerRetrait nom={a.nom} onAnnuler={() => setARetirer(null)}
                  onRetirer={() => { setARetirer(null); edition.retirer(a) }} />
              </td>
            </tr>
          )
          : (
            <tr key={a.id ?? a.nom}>
              <td>
                <span className="em-nom-ligne">{a.nom}</span>
                <LienApprenant apprenant={a} feuille={feuille} onEnvoyer={edition?.envoyerLien && (() => edition.envoyerLien(a))} />
                <BoutonDepart apprenant={a} feuille={feuille} onDepart={edition?.depart && ((heure) => edition.depart(a, heure))} />
              </td>
              <td className="em-case">
                {a.signature
                  ? (
                    <span className="em-signee">
                      <img src={a.signature} alt={`Signature de ${a.nom}`} />
                      <StatutApprenant apprenant={a} />
                    </span>
                  )
                  : (
                    <>
                      <span className="em-case-vide" aria-hidden="true" />
                      <StatutApprenant apprenant={a} />
                    </>
                  )}
              </td>
              {retirable && (
                <td className="em-actions">
                  <MenuLigne libelle={`Actions pour ${a.nom}`} choix="Retirer de la feuille" onChoisir={() => setARetirer(a.id)} />
                </td>
              )}
            </tr>
          )))}
      </tbody>
    </table>
  )
}

// Tableau du formateur ; SCRUM-266 (RG-E48) : menu ⋯ « Changer de formateur » sur une feuille à venir ou à lancer
function TableFormateur({ feuille, edition, onChanger }) {
  const changeable = edition && feuille.modifiable?.formateur
  return (
    <table className="em-table">
      <thead><tr><th scope="col">Formateur</th><th scope="col">Signature</th>{edition && <th scope="col" aria-label="Actions" />}</tr></thead>
      <tbody>
        <tr>
          <td>{feuille.formateur || 'Aucun formateur'}{feuille.remplacant && <span className="em-remplacant">Remplaçant</span>}</td>
          <td className="em-case">
            {feuille.signature_formateur
              ? <img src={feuille.signature_formateur} alt={`Signature de ${feuille.formateur}`} />
              : <span className="em-case-vide" aria-hidden="true" />}
          </td>
          {edition && (
            <td className="em-actions">
              {changeable
                ? <MenuLigne libelle="Actions pour le formateur" choix="Changer de formateur" onChoisir={onChanger} />
                : <span className="em-aide" title="La feuille est lancée : le formateur ne peut plus changer">—</span>}
            </td>
          )}
        </tr>
      </tbody>
    </table>
  )
}

// Présentation fixe du haut de la feuille, quand le serveur n'envoie pas celle du modèle
function EnTeteFixe({ feuille }) {
  return (
    <>
      <div className="em-feuille-tete">
        <div>
          <b>{feuille.organisme.nom}</b>
          {feuille.organisme.nda && <span className="em-aide">Déclaration d’activité n° {feuille.organisme.nda}</span>}
          <span className="em-aide">{feuille.organisme.adresse}</span>
        </div>
      </div>
      <h2 className="em-feuille-titre">FEUILLE D’ÉMARGEMENT</h2>
      <table className="em-infos">
        <tbody>
          <tr><th scope="row">Formation</th><td>{feuille.formation}</td></tr>
          <tr><th scope="row">Date</th><td>{feuille.date_libelle} · {feuille.periode_libelle}</td></tr>
          <tr><th scope="row">Horaires</th><td>{horaires(feuille)}</td></tr>
          <tr><th scope="row">Lieu</th><td>{feuille.lieu}</td></tr>
        </tbody>
      </table>
    </>
  )
}

// RG-E47 : la feuille dans la présentation du PDF (en pleine largeur, comme un écran normal) : en-tête de
// l'organisme, Formation / Date / Horaires / Lieu, les apprenants et le formateur avec leur case de signature
// (vide tant qu'il n'a pas signé). SCRUM-266 : `edition` (feuille ouverte par le gestionnaire) ajoute les
// modifications permises par le statut de la feuille ; sans `edition`, consultation seule (écran formateur).
export function FeuilleEmargement({ feuille, edition = null }) {
  const { texte, classe } = pastille(feuille)
  const [panneau, setPanneau] = useState(null) // 'apprenant' | 'formateur' | 'horaires'
  const fermer = () => setPanneau(null)
  const importable = edition && feuille.modifiable?.modele
  return (
    <article className="em-feuille" aria-label={`Feuille d’émargement · ${dateCourte(feuille.date)} ${feuille.periode_libelle}`}>
      <div className="em-feuille-outils">
        <span className={`pill ${classe}`}>{texte}</span>
        <span className="em-feuille-actions">
          <BoutonCloturer feuille={feuille} onCloturer={edition?.cloturer} />
          {edition && feuille.modifiable?.horaires && (
            <button type="button" className="btn btn-line btn-sm" onClick={() => setPanneau('horaires')}>Modifier horaires et lieu</button>
          )}
          {importable && (
            <MenuImporter modele={feuille.modele} modelesFormation={feuille.modeles_formation}
              onChoisir={edition.choisirModele} onImporter={edition.importerModele} />
          )}
        </span>
      </div>
      {feuille.horaires_modifies && <p className="em-horaires-note">Horaires ou lieu modifiés pour cette demi-journée</p>}
      {feuille.cloture_auto && <p className="em-aide">Clôturée automatiquement, 30 minutes après l’heure de fin.</p>}
      <CommentaireFeuille feuille={feuille} onEnregistrer={edition?.commenter} />
      {panneau === 'horaires' && <FenetreHoraires feuille={feuille} onEnregistrer={edition.modifierHoraires} onFermer={fermer} />}
      {feuille.presentation
        ? <DocumentModele contenu={feuille.presentation.avant} nom="Haut de la feuille (modèle)" />
        : <EnTeteFixe feuille={feuille} />}
      {/* Pas de titre « Apprenants » au-dessus du tableau (maquette prototype-sessions) : seulement le bouton, à droite */}
      {edition && feuille.modifiable?.apprenants && (
        <div className="em-barre">
          <button type="button" className="btn btn-line btn-sm" aria-expanded={panneau === 'apprenant'}
            onClick={() => setPanneau(panneau === 'apprenant' ? null : 'apprenant')}>+ Ajouter un apprenant</button>
        </div>
      )}
      {panneau === 'apprenant' && (
        <PanneauRecherche titre="Ajouter un apprenant" placeholder="Nom et prénom, ex. Julie Martin" apprenant
          chercher={edition.chercherApprenants} onFermer={fermer}
          onChoisir={(id) => edition.ajouter({ apprenant: id }).then(fermer)}
          onCreer={(creer) => edition.ajouter({ creer }).then(fermer)} />
      )}
      <TableApprenants feuille={feuille} edition={edition} />
      <TableFormateur feuille={feuille} edition={edition} onChanger={() => setPanneau('formateur')} />
      {panneau === 'formateur' && (
        <PanneauRecherche titre="Changer de formateur pour cette demi-journée" placeholder="Nom et prénom du remplaçant"
          apprenant={false} chercher={edition.chercherFormateurs} onFermer={fermer}
          onChoisir={(id) => edition.changerFormateur({ formateur: id }).then(fermer)}
          onCreer={(creer) => edition.changerFormateur({ creer }).then(fermer)} />
      )}
      {feuille.presentation?.apres && (
        <div className="em-feuille-bas"><DocumentModele contenu={feuille.presentation.apres} nom="Bas de la feuille (modèle)" /></div>
      )}
      {edition && <Modifications modifications={feuille.modifications} />}
    </article>
  )
}

// Page « Ouvrir » / « Voir la feuille » de l'onglet Émargement (gestionnaire) ; SCRUM-266 : modifications
export function PageFeuille() {
  const { id, feuille: feuilleId } = useParams()
  const [feuille, setFeuille] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [message, setMessage] = useState(null)
  useEffect(() => { feuilleSession(id, feuilleId).then(setFeuille).catch(setErreur) }, [id, feuilleId])
  // SCRUM-270 (RG-E29) : « x/y signés » et statuts à jour sans recharger la page
  const chargerSuivi = useCallback(() => suiviDepuisCompte(id, feuilleId), [id, feuilleId])
  useSuiviDirect(chargerSuivi, feuille?.statut === 'EN_COURS', setFeuille)

  // Après une modification réussie : la feuille renvoyée par le serveur et son message ; un refus : son message
  const appliquer = useCallback(async (action) => {
    try {
      const resultat = await action()
      setFeuille(resultat)
      const avertissements = resultat.avertissements || []
      setMessage({ texte: [resultat.message, ...avertissements].join(' '), ok: avertissements.length === 0 })
    } catch (e) {
      setMessage({ texte: e.message, ok: false })
      throw e
    }
  }, [])
  const chercherA = useCallback((q) => chercherApprenants(id, feuilleId, q).then((r) => r.apprenants), [id, feuilleId])
  const chercherF = useCallback((q) => chercherFormateurs(id, feuilleId, q).then((r) => r.formateurs), [id, feuilleId])
  const edition = {
    retirer: (a) => appliquer(() => retirerApprenant(id, feuilleId, a.id)).catch(() => {}),
    ajouter: (corps) => appliquer(() => ajouterApprenant(id, feuilleId, corps)),
    changerFormateur: (corps) => appliquer(() => changerFormateur(id, feuilleId, corps)),
    chercherApprenants: chercherA,
    chercherFormateurs: chercherF,
    choisirModele: (corps) => appliquer(() => choisirModeleFeuille(id, feuilleId, corps)).catch(() => {}),
    importerModele: (fichier) => appliquer(() => importerModeleFeuille(id, feuilleId, fichier)).catch(() => {}),
    modifierHoraires: (corps) => appliquer(() => modifierHoraires(id, feuilleId, corps)),
    envoyerLien: (a) => appliquer(() => envoyerLienDepuisCompte(id, feuilleId, a.id)).catch(() => {}), // SCRUM-269
    depart: (a, heure) => appliquer(() => departDepuisCompte(id, feuilleId, a.id, heure)), // SCRUM-270 (RG-E17)
    // SCRUM-271 : la demande de confirmation s'affiche à côté du bouton, pas dans le bandeau
    cloturer: async (confirme) => {
      try {
        await appliquer(() => cloturerDepuisCompte(id, feuilleId, confirme))
      } catch (e) {
        if (e.code === 'CONFIRMATION_REQUISE') {
          setMessage(null)
          throw e
        }
      }
    },
    commenter: (texte) => appliquer(() => commenterFeuille(id, feuilleId, texte)).catch(() => {}),
  }
  return (
    <div className="wrap em-page">
      <Link className="fs-retour" to={`/sessions/${id}`} state={{ onglet: 'emargement' }}>‹ Émargement de la session</Link>
      {erreur && <ErreurChargement erreur={erreur} />}
      {!erreur && !feuille && <p className="chargement">Chargement de la feuille…</p>}
      {message && (
        <div className={`sp-bandeau ${message.ok ? '' : 'em-bandeau-ko'}`} role={message.ok ? 'status' : 'alert'}>
          {message.ok && <Icone nom="check" taille={18} epaisseur={2.4} />}<span>{message.texte}</span>
          <button type="button" className="sp-fermer" aria-label="Fermer le message" onClick={() => setMessage(null)}><Icone nom="x" taille={18} /></button>
        </div>
      )}
      {feuille && <FeuilleEmargement feuille={feuille} edition={edition} />}
    </div>
  )
}
