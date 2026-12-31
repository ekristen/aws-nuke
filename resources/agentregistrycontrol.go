package resources

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"

	"github.com/aws/aws-sdk-go-v2/aws/arn"
	"github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol"
	agentregistrytypes "github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
)

// Shared helpers for the AWS Agent Registry resources.

// agentRegistryMaxResults is the largest page size the Agent Registry List operations accept.
const agentRegistryMaxResults int32 = 100

// agentRegistryMaxAttempts caps how many deletes (or, for auto-detection, updates) of one resource a run
// starts. A request the service accepts but that never takes effect would otherwise be started again on
// every retry, keeping the item processing so the run never ends, whatever --max-wait-retries is set to.
const agentRegistryMaxAttempts = 3

// agentRegistryMaxChecks caps how many times one accepted request is checked before it counts as stuck, and
// how many times Remove holds while the resource is busy. libnuke sleeps at least 5 seconds between passes,
// so this is at least 5 minutes.
const agentRegistryMaxChecks = 60

type AgentRegistry struct{}

// IsSupportedRegion reports whether AWS Agent Registry is available in the region. SDK v2 configs don't skip
// regions a service isn't in, and the endpoint doesn't resolve there, so without this every lister would
// fail in every other region.
func (a *AgentRegistry) IsSupportedRegion(region string) bool {
	// ref: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agentcore-regions.html
	supportedRegions := []string{
		"us-east-1",
		"us-east-2",
		"us-west-2",
		"ap-northeast-1",
		"ap-southeast-2",
		"ca-central-1",
		"eu-central-1",
		"eu-west-1",
		"eu-west-2",
		"us-gov-west-1",
	}

	return slices.Contains(supportedRegions, region)
}

// IsPublisherHomeRegion reports whether publishers are listed in the region. A publisher's ARN has no
// region because it applies across all regions of the partition, so listing it in every region would
// report it once per region. It is listed in one region per partition instead: us-east-1, the region the
// service documentation uses for every publisher call, and us-gov-west-1, the only AWS GovCloud (US)
// region the service is in. A run that excludes the home region doesn't see publishers.
func (a *AgentRegistry) IsPublisherHomeRegion(region string) bool {
	return slices.Contains([]string{"us-east-1", "us-gov-west-1"}, region)
}

// agentRegistryTags returns the tags of a registry or registry record. Tags only feed filters, so a failure
// is logged and the resource is kept without tags rather than failing the whole listing.
func agentRegistryTags(ctx context.Context, svc AgentRegistryAPI, logger *logrus.Entry, resourceARN *string) map[string]string {
	resp, err := svc.ListTagsForResource(ctx, &agentregistrycontrol.ListTagsForResourceInput{
		ResourceArn: resourceARN,
	})
	if err != nil {
		logger.WithError(err).Warnf("unable to fetch tags for agent registry resource: %s", ptr.ToString(resourceARN))
		return nil
	}

	return resp.Tags
}

func agentRegistryIsNotFound(err error) bool {
	var notFound *agentregistrytypes.ResourceNotFoundException
	return errors.As(err, &notFound)
}

// agentRegistryIsRejected reports whether the service may have turned a request down because of the
// resource's current state. That is documented as ConflictException, but the model also has a
// ResourceConflict reason for ValidationException, so both are matched. The caller then reads the
// resource's state to decide, so a ValidationException for another reason is still returned as is.
func agentRegistryIsRejected(err error) bool {
	var conflict *agentregistrytypes.ConflictException
	var validation *agentregistrytypes.ValidationException

	return errors.As(err, &conflict) || errors.As(err, &validation)
}

// agentRegistryListError turns the service's answer for a feature the region doesn't offer into a skip, so
// the region is passed over quietly. Every other error is returned as is, so a failed listing stays visible.
func agentRegistryListError(err error, region string) error {
	var validation *agentregistrytypes.ValidationException
	if errors.As(err, &validation) && validation.Reason == agentregistrytypes.ValidationExceptionReasonUnsupportedInRegion {
		return liberrors.ErrSkipRequest(fmt.Sprintf("agent registry operation is not supported in region %s", region))
	}

	return err
}

// agentRegistryARNAccount returns the account ID in an ARN, or an empty string if it can't be parsed.
func agentRegistryARNAccount(value *string) string {
	parsed, err := arn.Parse(ptr.ToString(value))
	if err != nil {
		return ""
	}

	return parsed.AccountID
}

// agentRegistryARNRegion returns the region in an ARN, or an empty string if it can't be parsed.
func agentRegistryARNRegion(value *string) string {
	parsed, err := arn.Parse(ptr.ToString(value))
	if err != nil {
		return ""
	}

	return parsed.Region
}

// agentRegistryOptionalString returns nil for an empty string, so the property is left out.
func agentRegistryOptionalString(value string) *string {
	if value == "" {
		return nil
	}

	return &value
}

// agentRegistryStatus formats a status and its optional reason for an error message.
func agentRegistryStatus(status string, reason *string) string {
	if ptr.ToString(reason) == "" {
		return status
	}

	return fmt.Sprintf("%s (%s)", status, *reason)
}

// agentRegistryRemoveFailure returns the error of a Remove that failed, or nil for one that succeeded or holds.
func agentRegistryRemoveFailure(err error) error {
	var hold liberrors.ErrHoldResource
	if errors.As(err, &hold) {
		return nil
	}

	return err
}

// agentRegistrySettledError is what HandleWait returns once a resource has settled without the change taking
// effect. libnuke replaces a Failed item's reason with this error, so when the last Remove failed, that error is
// returned with the status, keeping the real cause in the report and reachable with errors.Is and errors.As.
func agentRegistrySettledError(removeErr error, msg, status string) error {
	if removeErr != nil {
		return fmt.Errorf("%w (status is %s)", removeErr, status)
	}

	return fmt.Errorf("%s, status is %s", msg, status)
}

// agentRegistryRetries bounds the retries of one asynchronous resource in a run.
//
// libnuke calls Remove again for a held item and for a Failed one, and a Failed item gets Remove and then
// HandleWait in the same pass. Without these counters a request that is accepted but never takes effect, a
// resource that stays busy, or a check that never settles would keep the item processing forever.
type agentRegistryRetries struct {
	// attempts counts the requests the service accepted in this run. It is never reset.
	attempts int
	// checks counts the HandleWait checks since the last accepted request.
	checks int
	// holds counts the times Remove held because the resource was busy. It is never reset.
	holds int
	// removeErr is the error of the last Remove, unless it succeeded or held. HandleWait reports it.
	removeErr error
	// held is whether the last Remove held. A Failed item gets HandleWait in the same pass, and an error
	// there would turn the hold back into a failure, so HandleWait returns nil for libnuke to re-list it.
	held bool
}

// exhausted returns the error Remove returns once every attempt has been used, or nil if one is left.
func (r *agentRegistryRetries) exhausted(what string) error {
	if r.attempts < agentRegistryMaxAttempts {
		return nil
	}

	return fmt.Errorf("%s did not complete after %d attempts", what, r.attempts)
}

// accepted records a request that the service accepted, which starts a new round of checks.
func (r *agentRegistryRetries) accepted() {
	r.attempts++
	r.checks = 0
}

// hold returns ErrHoldResource while the resource is busy, and a plain error once it has held too often, so
// a resource that never settles fails the run instead of holding it open.
func (r *agentRegistryRetries) hold(msg string) error {
	if r.holds >= agentRegistryMaxChecks {
		return fmt.Errorf("%s, still the case after %d checks", msg, r.holds)
	}

	r.holds++

	return liberrors.ErrHoldResource(msg)
}

// wait returns ErrWaitResource while the accepted request is in progress, and a settled error once it has
// been checked too often, so the request is started again, up to agentRegistryMaxAttempts times.
func (r *agentRegistryRetries) wait(what, status string) error {
	if r.checks >= agentRegistryMaxChecks {
		return agentRegistrySettledError(r.removeErr,
			fmt.Sprintf("%s did not finish after %d checks", what, r.checks), status)
	}

	r.checks++

	return liberrors.ErrWaitResource(fmt.Sprintf("%s in progress, status is %s", what, status))
}

// record keeps the outcome of a Remove for HandleWait, and returns its error.
func (r *agentRegistryRetries) record(err error) error {
	var hold liberrors.ErrHoldResource
	r.held = errors.As(err, &hold)
	r.removeErr = agentRegistryRemoveFailure(err)

	return err
}
