package resources

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"

	"github.com/aws/aws-sdk-go-v2/service/credentialbrokercontrol"
	credentialbrokertypes "github.com/aws/aws-sdk-go-v2/service/credentialbrokercontrol/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
)

// Shared helpers for the AWS IAM Credential Broker resources. Only the control plane holds state; the
// data plane (GetOAuthToken, GetApiKey) has nothing to delete.

// credentialBrokerMaxResults is the largest page size the Credential Broker List operations accept.
const credentialBrokerMaxResults int32 = 20

// credentialBrokerMaxDeleteAttempts caps how many deletes of one resource a run starts. A provider whose
// delete fails stays in DELETING so that the delete can be retried, so a delete that doesn't finish is
// started again, but only this many times. After that the item fails, so the run can end.
const credentialBrokerMaxDeleteAttempts = 3

// credentialBrokerMaxChecks caps the status checks after each delete, and the passes a resource holds for
// while it settles before one. libnuke checks once per pass and passes are at least 5 seconds apart, so
// this is at least five minutes.
const credentialBrokerMaxChecks = 60

type CredentialBroker struct{}

// IsSupportedRegion reports whether Credential Broker is available in the region. SDK v2 configs don't skip
// regions a service isn't in, so without this every lister would fail in every other region.
//
// Credential Broker is in preview and AWS doesn't publish a list of its regions yet. These are the
// commercial regions whose CloudFormation registry has the AWS::CredentialBroker resource types (checked
// 2026-12-16). Recheck the list when AWS publishes the service's endpoints.
func (c *CredentialBroker) IsSupportedRegion(region string) bool {
	supportedRegions := []string{
		"us-east-1",
		"us-east-2",
		"us-west-1",
		"us-west-2",
		"af-south-1",
		"ap-east-1",
		"ap-east-2",
		"ap-northeast-1",
		"ap-northeast-2",
		"ap-northeast-3",
		"ap-south-1",
		"ap-south-2",
		"ap-southeast-1",
		"ap-southeast-2",
		"ap-southeast-3",
		"ap-southeast-4",
		"ap-southeast-5",
		"ap-southeast-6",
		"ca-central-1",
		"ca-west-1",
		"eu-central-1",
		"eu-central-2",
		"eu-north-1",
		"eu-south-1",
		"eu-south-2",
		"eu-west-1",
		"eu-west-2",
		"eu-west-3",
		"il-central-1",
		"mx-central-1",
		"sa-east-1",
	}

	return slices.Contains(supportedRegions, region)
}

// credentialBrokerTags returns the tags of a credential provider or pool. Tags only feed filters, so a
// failure is logged and the resource is kept without tags rather than failing the whole listing.
func credentialBrokerTags(
	ctx context.Context, svc CredentialBrokerControlAPI, logger *logrus.Entry, arn *string) map[string]string {
	resp, err := svc.ListTagsForResource(ctx, &credentialbrokercontrol.ListTagsForResourceInput{
		ResourceArn: arn,
	})
	if err != nil {
		logger.WithError(err).Warnf("unable to fetch tags for credential broker resource: %s", ptr.ToString(arn))
		return nil
	}

	return resp.Tags
}

// credentialBrokerIsNotFound reports whether the service reported the resource as not found. That is how
// a deleted resource is reported, but also, the API says, one that is still being created.
func credentialBrokerIsNotFound(err error) bool {
	var notFound *credentialbrokertypes.ResourceNotFoundException
	return errors.As(err, &notFound)
}

func credentialBrokerIsConflict(err error) bool {
	var conflict *credentialbrokertypes.ConflictException
	return errors.As(err, &conflict)
}

// credentialBrokerSettledError is what HandleWait returns once a resource has settled without being
// deleted. libnuke replaces a Failed item's reason with this error, so when the last Remove failed, that
// error is returned with the status, keeping the real cause in the report and reachable with errors.Is and
// errors.As.
func credentialBrokerSettledError(removeErr error, msg, status string) error {
	if removeErr != nil {
		return fmt.Errorf("%w (status is %s)", removeErr, status)
	}

	return fmt.Errorf("%s, status is %s", msg, status)
}

// credentialBrokerDeletion bounds the deletion of one credential provider or pool within a run. Both delete
// asynchronously and report progress only through their status, and a failed delete can leave the resource
// in DELETING, so every wait is counted: a resource that never settles or never finishes deleting ends in
// a plain error, which libnuke reports as failed, instead of keeping the run going.
type credentialBrokerDeletion struct {
	// attempts counts the deletes the service accepted in this run. It is never reset.
	attempts int
	// checks counts the status checks since the last accepted delete: HandleWait calls, and Remove calls
	// that hold.
	checks int
	// notFound counts the HandleWait calls in a row that found the resource gone. libnuke calls HandleWait
	// again after one only if it still lists the resource. It is reset by a read that returns a status and
	// by an accepted delete, but not by any other outcome of Remove.
	notFound int
	// holding is set when the last Remove held.
	holding bool
	// removeErr is the error of the last Remove, unless it succeeded or held. HandleWait reports it.
	removeErr error
}

// begin returns an error once the run has started credentialBrokerMaxDeleteAttempts deletes of the resource.
func (d *credentialBrokerDeletion) begin(kind string) error {
	if d.attempts >= credentialBrokerMaxDeleteAttempts {
		return fmt.Errorf("%s deletion did not complete after %d attempts", kind, d.attempts)
	}

	return nil
}

// started records a delete the service accepted, or found already in progress.
func (d *credentialBrokerDeletion) started() {
	d.attempts++
	d.checks = 0
	d.notFound = 0
}

// hold returns ErrHoldResource while the resource is in a transition that ends on its own, and err once it
// has held for credentialBrokerMaxChecks passes, so a transition that never ends still fails the item.
func (d *credentialBrokerDeletion) hold(kind, status string, err error) error {
	d.checks++
	if d.checks > credentialBrokerMaxChecks {
		return fmt.Errorf("%s did not settle after %d checks, status is %s: %w",
			kind, credentialBrokerMaxChecks, status, err)
	}

	return liberrors.ErrHoldResource(fmt.Sprintf("waiting for %s to settle, status is %s", kind, status))
}

// record keeps the outcome of a Remove for HandleWait and returns err unchanged.
func (d *credentialBrokerDeletion) record(err error) error {
	var hold liberrors.ErrHoldResource
	d.holding = errors.As(err, &hold)
	d.removeErr = nil
	if !d.holding {
		d.removeErr = err
	}

	return err
}

// wait is HandleWait for a resource read back with the given status, or with the error of reading it.
// Callers return nil without reading the resource while the last Remove held: libnuke calls HandleWait
// right after Remove for an item that had failed, and nil leaves a held item held, so the next pass calls
// Remove again.
func (d *credentialBrokerDeletion) wait(kind, status string, err error) error {
	d.checks++

	switch {
	case credentialBrokerIsNotFound(err):
		return d.gone(kind)
	case err != nil:
		return err
	}

	d.notFound = 0

	// ProviderStatus and Status share their values.
	deleting := status == string(credentialbrokertypes.StatusDeleting)

	switch {
	case !deleting && d.removeErr != nil:
		return credentialBrokerSettledError(d.removeErr, kind+" is not being deleted", status)
	case d.checks > credentialBrokerMaxChecks:
		// A delete that failed or stalled leaves the resource in DELETING. Failing the item makes libnuke call
		// Remove again, which starts another delete, up to credentialBrokerMaxDeleteAttempts.
		return credentialBrokerSettledError(d.removeErr,
			fmt.Sprintf("%s deletion did not finish after %d checks", kind, credentialBrokerMaxChecks), status)
	}

	// DELETING, or, right after an accepted delete, a status that doesn't show the delete yet.
	return liberrors.ErrWaitResource(fmt.Sprintf("%s status is %s", kind, status))
}

// gone is wait for a resource the service reports as not found, which means gone or not visible yet. With
// nil, libnuke lists the resources again: one that is no longer listed is finished, and one that still is
// keeps its state, which can be Waiting, and gets HandleWait again. So these reads are capped on their own,
// whatever the last Remove returned. checks doesn't cap them: the first one after the checks cap or a
// failed Remove returns nil, so a resource that is gone still finishes.
func (d *credentialBrokerDeletion) gone(kind string) error {
	d.notFound++
	if d.notFound <= credentialBrokerMaxChecks {
		return nil
	}

	msg := fmt.Sprintf("%s is not found but still listed after %d checks", kind, credentialBrokerMaxChecks)
	if d.removeErr != nil {
		return fmt.Errorf("%w (%s)", d.removeErr, msg)
	}

	return errors.New(msg)
}
