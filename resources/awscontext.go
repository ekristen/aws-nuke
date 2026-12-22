package resources

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"

	awscontext "github.com/aws/aws-sdk-go-v2/service/context"
	awscontexttypes "github.com/aws/aws-sdk-go-v2/service/context/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
)

// Shared helpers for the AWS Context resources. The SDK package is named context, so it is imported as
// awscontext to keep it apart from the standard library.

// awsContextMaxResults is the largest page size the AWS Context List operations accept.
const awsContextMaxResults int32 = 100

// awsContextMaxDeleteAttempts caps how many deletes of one AWS Context resource a run starts. A delete that
// AWS Context accepts but that never completes would otherwise be started again on every retry, keeping the
// item processing so the run never ends, whatever --max-wait-retries is set to.
const awsContextMaxDeleteAttempts = 3

// awsContextMaxWaitChecks caps how many times HandleWait checks a resource after one delete, and how many
// times a resource is held. libnuke makes one check or hold per pass and sleeps --run-sleep-delay between
// passes, so at the default of 5 seconds this is at least 5 minutes, the time AWS Context documents for an
// ontology's delete conflicts to clear. A shorter delay shortens these waits.
const awsContextMaxWaitChecks = 60

type AWSContext struct{}

// IsSupportedRegion reports whether AWS Context is available in the region. Its endpoints are dual-stack
// only and resolve in every region, so without this every lister would fail in every other region.
func (a *AWSContext) IsSupportedRegion(region string) bool {
	// ref: https://docs.aws.amazon.com/context/latest/userguide/what-is-supported-regions.html
	supportedRegions := []string{
		"us-east-1",
		"us-west-2",
		"eu-west-1",
	}

	return slices.Contains(supportedRegions, region)
}

// awsContextTags returns the tags of an AWS Context resource. Tags only feed filters, so a failure is logged
// and the resource is kept without tags rather than failing the whole listing. A summary without an ARN
// has no tags to look up.
func awsContextTags(ctx context.Context, svc AWSContextAPI, logger *logrus.Entry, arn *string) map[string]string {
	if arn == nil {
		return nil
	}

	resp, err := svc.ListTagsForResource(ctx, &awscontext.ListTagsForResourceInput{
		ResourceArn: arn,
	})
	if err != nil {
		logger.WithError(err).Warnf("unable to fetch tags for aws context resource: %s", ptr.ToString(arn))
		return nil
	}

	return resp.Tags
}

func awsContextIsNotFound(err error) bool {
	var notFound *awscontexttypes.ResourceNotFoundException
	return errors.As(err, &notFound)
}

func awsContextIsConflict(err error) bool {
	var conflict *awscontexttypes.ConflictException
	return errors.As(err, &conflict)
}

func awsContextIsHold(err error) bool {
	var hold liberrors.ErrHoldResource
	return errors.As(err, &hold)
}

// awsContextRemoveFailure returns the error of a Remove that failed, or nil for one that succeeded or holds.
func awsContextRemoveFailure(err error) error {
	if awsContextIsHold(err) {
		return nil
	}

	return err
}

// awsContextSettledError is what HandleWait returns for a resource that isn't deleted and won't be without
// another Remove. libnuke replaces a Failed item's reason with this error, so when the last Remove failed,
// that error is returned with the status, keeping the real cause in the report and reachable with errors.Is
// and errors.As.
func awsContextSettledError(removeErr error, msg, status string) error {
	if removeErr != nil {
		return fmt.Errorf("%w (status is %s)", removeErr, status)
	}

	return fmt.Errorf("%s, status is %s", msg, status)
}

// awsContextListedError is what HandleWait returns for a resource that AWS Context no longer reports.
// listedChecks counts those checks since the last accepted delete, apart from any checks of its status. Up to
// awsContextMaxWaitChecks it returns nil, so libnuke lists the resources again and finishes the item if it
// isn't listed. That goes for a Failed item too, such as one past awsContextMaxDeleteAttempts: libnuke calls
// Remove and then HandleWait on it every pass, and a nil keeps the reason Remove gave while it is still
// listed. After that, it returns an error, or the error of the last Remove if it failed, so a resource that
// stays listed can't keep the run going.
func awsContextListedError(listedChecks int, removeErr error, what string) error {
	switch {
	case listedChecks <= awsContextMaxWaitChecks:
		return nil
	case removeErr != nil:
		return removeErr
	}

	return fmt.Errorf("%s is still listed %d checks after it was deleted", what, awsContextMaxWaitChecks)
}

// awsContextString returns the name of a resource, or its ID when the summary has no name. List summaries
// only guarantee the ID.
func awsContextString(name, id *string) string {
	if ptr.ToString(name) != "" {
		return *name
	}

	return ptr.ToString(id)
}
