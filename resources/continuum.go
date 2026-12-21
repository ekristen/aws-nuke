package resources

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"
	"go.uber.org/ratelimit"

	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
)

// Shared helpers for the AWS Continuum resources.

// continuumMaxResults is the largest page size the Continuum List operations accept.
const continuumMaxResults int32 = 100

// continuumMaxDeleteAttempts caps how many deletes of one resource a run starts. A delete that Continuum
// accepts but that never completes would otherwise be started again on every retry, keeping the item
// processing so the run never ends, whatever --max-wait-retries is set to.
const continuumMaxDeleteAttempts = 3

// continuumMaxWaitChecks caps how many times a run checks on one delete attempt, or on the runs a pentest is
// waiting for, before giving up on it. Each check is one pass of the run, which is at least 5 seconds.
const continuumMaxWaitChecks = 60

// continuumRateLimit paces the calls made once per listed item, such as the tag lookups. Every call to the
// Continuum endpoint counts toward one account quota of 10 requests per second with a burst of 10, so this
// leaves room for the List calls of the other Continuum resource types running at the same time. It has no
// slack, so idle time doesn't build up a burst.
// ref: https://docs.aws.amazon.com/continuum/latest/userguide/quotas.html
var continuumRateLimit = ratelimit.New(5, ratelimit.WithoutSlack)

// Continuum is embedded by the listers of the code vulnerability and penetration testing resources.
type Continuum struct{}

// IsSupportedRegion reports whether the code vulnerability and penetration testing resources are available in
// the region. SDK v2 configs don't skip regions a service isn't in, and the dual-stack endpoint doesn't
// resolve there, so without this every lister would fail in every other region. The user guide has no region
// table for these capabilities; the regions are the ones it publishes the service's source access IP
// addresses for.
func (c *Continuum) IsSupportedRegion(region string) bool {
	// ref: https://docs.aws.amazon.com/continuum/latest/userguide/integrations.html#integrations-ip-addresses
	supportedRegions := []string{
		"us-east-1",
		"us-west-2",
	}

	return slices.Contains(supportedRegions, region)
}

// ContinuumSupplyChain is embedded by the listers of the software supply chain resources.
type ContinuumSupplyChain struct{}

// IsSupportedRegion reports whether the software supply chain resources are available in the region. They
// are in one more region than the other Continuum resources.
func (c *ContinuumSupplyChain) IsSupportedRegion(region string) bool {
	// ref: https://docs.aws.amazon.com/continuum/latest/userguide/software-supply-chain.html#software-supply-chain-regions-endpoints
	supportedRegions := []string{
		"us-east-1",
		"us-west-2",
		"eu-central-1",
	}

	return slices.Contains(supportedRegions, region)
}

// continuumTags returns the tags of a Continuum resource. Tags only feed filters, so a failure is logged and
// the resource is kept without tags rather than failing the whole listing, so tag filters can't match it in
// that run.
func continuumTags(ctx context.Context, svc ContinuumAPI, logger *logrus.Entry, arn *string) map[string]string {
	continuumRateLimit.Take()

	resp, err := svc.ListTagsForResource(ctx, &continuum.ListTagsForResourceInput{
		ResourceArn: arn,
	})
	if err != nil {
		logger.WithError(err).Warnf("unable to fetch tags for continuum resource: %s", ptr.ToString(arn))
		return nil
	}

	return resp.Tags
}

// continuumDisplayName returns the name of a resource, or its ID if it has none.
func continuumDisplayName(name, id *string) string {
	if n := ptr.ToString(name); n != "" {
		return n
	}

	return ptr.ToString(id)
}

func continuumIsNotFound(err error) bool {
	var notFound *continuumtypes.ResourceNotFoundException
	return errors.As(err, &notFound)
}

func continuumIsConflict(err error) bool {
	var conflict *continuumtypes.ConflictException
	return errors.As(err, &conflict)
}

// continuumDeletion tracks the asynchronous deletion of one resource across the passes of a run. libnuke
// retries a Failed item with Remove and then HandleWait in the same pass, so both caps are needed: the checks
// bound one wait, and the attempts bound how often the wait starts over.
type continuumDeletion struct {
	// attempts counts the deletes Continuum accepted in this run. Remove never resets it.
	attempts int
	// checks counts the HandleWait calls since the last accepted delete.
	checks int
	// removeErr is the error of the last Remove, if it failed. HandleWait reports it.
	removeErr error
}

// exhausted returns the error Remove reports once no further delete may be started, or nil while one may.
func (d *continuumDeletion) exhausted(kind string) error {
	if d.attempts >= continuumMaxDeleteAttempts {
		return fmt.Errorf("%s deletion did not complete after %d attempts", kind, d.attempts)
	}

	return nil
}

// accepted records a delete that Continuum accepted, which starts a new wait.
func (d *continuumDeletion) accepted() {
	d.attempts++
	d.checks = 0
}

// wait is what HandleWait returns for a resource that still exists. It waits until the checks of the current
// attempt run out, then returns a plain error so the item fails and Remove starts the next attempt. If the last
// Remove failed, its error is returned with the status, because libnuke replaces a Failed item's reason with
// HandleWait's error and the real cause must stay in the report.
func (d *continuumDeletion) wait(kind, status string) error {
	if d.removeErr != nil {
		return fmt.Errorf("%w (status is %s)", d.removeErr, status)
	}

	d.checks++
	if d.checks > continuumMaxWaitChecks {
		return fmt.Errorf("%s deletion did not complete after %d checks, status is %s",
			kind, continuumMaxWaitChecks, status)
	}

	return liberrors.ErrWaitResource(fmt.Sprintf("%s status is %s", kind, status))
}
