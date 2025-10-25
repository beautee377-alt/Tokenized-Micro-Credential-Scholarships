(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-PROPOSAL-NOT-FOUND u101)
(define-constant ERR-PROPOSAL-CLOSED u102)
(define-constant ERR-ALREADY-VOTED u103)
(define-constant ERR-INVALID-THRESHOLD u104)
(define-constant ERR-EXECUTION-FAILED u105)
(define-constant ERR-INVALID-LEARNER u106)
(define-constant ERR-INVALID-AMOUNT u107)
(define-constant ERR-VOTING-NOT-STARTED u108)
(define-constant ERR-VOTING-NOT-ENDED u109)

(define-constant VOTING-PERIOD u144)
(define-constant QUORUM-PERCENT u51)
(define-constant PASS-THRESHOLD u66)

(define-data-var next-proposal-id uint u0)
(define-data-var dao-admin principal tx-sender)

(define-map proposals
  uint
  {
    learner: principal,
    amount: uint,
    credential-id: uint,
    justification: (string-ascii 280),
    votes-for: uint,
    votes-against: uint,
    status: (string-ascii 20),
    submitted-at: uint,
    voting-start: uint,
    executed: bool
  }
)

(define-map votes
  { proposal-id: uint, voter: principal }
  { vote: bool, weight: uint }
)

(define-read-only (get-proposal (id uint))
  (map-get? proposals id)
)

(define-read-only (has-voted (proposal-id uint) (voter principal))
  (is-some (map-get? votes { proposal-id: proposal-id, voter: voter }))
)

(define-read-only (get-vote-weight (proposal-id uint) (voter principal))
  (default-to u0
    (get weight (map-get? votes { proposal-id: proposal-id, voter: voter }))
  )
)

(define-private (validate-learner (learner principal))
  (and (not (is-eq learner tx-sender)) (not (is-eq learner (var-get dao-admin))))
)

(define-private (validate-amount (amount uint))
  (> amount u0)
)

(define-private (validate-justification (text (string-ascii 280)))
  (> (len text) u0)
)

(define-public (submit-proposal
  (learner principal)
  (amount uint)
  (credential-id uint)
  (justification (string-ascii 280))
)
  (let (
    (proposal-id (var-get next-proposal-id))
    (current-height block-height)
  )
    (asserts! (is-eq tx-sender (var-get dao-admin)) (err ERR-NOT-AUTHORIZED))
    (try! (if (validate-learner learner) (ok true) (err ERR-INVALID-LEARNER)))
    (try! (if (validate-amount amount) (ok true) (err ERR-INVALID-AMOUNT)))
    (try! (if (validate-justification justification) (ok true) (err ERR-INVALID-UPDATE-PARAM)))
    (map-set proposals proposal-id
      {
        learner: learner,
        amount: amount,
        credential-id: credential-id,
        justification: justification,
        votes-for: u0,
        votes-against: u0,
        status: "voting",
        submitted-at: current-height,
        voting-start: (+ current-height u1),
        executed: false
      }
    )
    (var-set next-proposal-id (+ proposal-id u1))
    (ok proposal-id)
  )
)

(define-public (cast-vote (proposal-id uint) (support bool) (weight uint))
  (let (
    (proposal (unwrap! (map-get? proposals proposal-id) (err ERR-PROPOSAL-NOT-FOUND)))
    (current-height block-height)
    (voting-start (get voting-start proposal))
    (voting-end (+ voting-start VOTING-PERIOD))
  )
    (asserts! (>= current-height voting-start) (err ERR-VOTING-NOT-STARTED))
    (asserts! (<= current-height voting-end) (err ERR-VOTING-NOT-ENDED))
    (asserts! (not (has-voted proposal-id tx-sender)) (err ERR-ALREADY-VOTED))
    (asserts! (> weight u0) (err ERR-INVALID-AMOUNT))
    (map-set votes
      { proposal-id: proposal-id, voter: tx-sender }
      { vote: support, weight: weight }
    )
    (if support
      (map-set proposals proposal-id
        (merge proposal { votes-for: (+ (get votes-for proposal) weight) })
      )
      (map-set proposals proposal-id
        (merge proposal { votes-against: (+ (get votes-against proposal) weight) })
      )
    )
    (ok true)
  )
)

(define-public (end-voting (proposal-id uint))
  (let (
    (proposal (unwrap! (map-get? proposals proposal-id) (err ERR-PROPOSAL-NOT-FOUND)))
    (current-height block-height)
    (voting-end (+ (get voting-start proposal) VOTING-PERIOD))
    (total-votes (+ (get votes-for proposal) (get votes-against proposal)))
    (quorum-met (>= (* total-votes u100) (* QUORUM-PERCENT u1000)))
    (pass-threshold-met (>= (* (get votes-for proposal) u100) (* PASS-THRESHOLD total-votes)))
  )
    (asserts! (> current-height voting-end) (err ERR-VOTING-NOT-STARTED))
    (asserts! (is-eq (get status proposal) "voting") (err ERR-PROPOSAL-CLOSED))
    (map-set proposals proposal-id
      (merge proposal
        { status: (if (and quorum-met pass-threshold-met) "passed" "failed") }
      )
    )
    (ok true)
  )
)

(define-public (execute-proposal (proposal-id uint))
  (let (
    (proposal (unwrap! (map-get? proposals proposal-id) (err ERR-PROPOSAL-NOT-FOUND)))
  )
    (asserts! (is-eq (get status proposal) "passed") (err ERR-EXECUTION-FAILED))
    (asserts! (not (get executed proposal)) (err ERR-EXECUTION-FAILED))
    (map-set proposals proposal-id
      (merge proposal { executed: true })
    )
    (as-contract (contract-call? .ScholarshipNFT mint (get learner proposal) (get credential-id proposal)))
    (as-contract (contract-call? .Treasury disburse (get learner proposal) (get amount proposal)))
  )
)

(define-public (update-admin (new-admin principal))
  (begin
    (asserts! (is-eq tx-sender (var-get dao-admin)) (err ERR-NOT-AUTHORIZED))
    (var-set dao-admin new-admin)
    (ok true)
  )
)

(define-read-only (get-next-proposal-id)
  (ok (var-get next-proposal-id))
)

(define-read-only (is-proposal-passed (id uint))
  (match (map-get? proposals id)
    p (and (is-eq (get status p) "passed") (not (get executed p)))
    false
  )
)