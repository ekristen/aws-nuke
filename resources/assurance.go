package resources

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/assurance"
	assurancetypes "github.com/aws/aws-sdk-go-v2/service/assurance/types"
)

// Shared helpers for the AWS Assurance resources.

// assuranceMaxResults is the largest page size the AWS Assurance List operations accept.
const assuranceMaxResults int32 = 1000

// assuranceMaxDeleteAttempts caps how many deletes of one AWS Assurance resource a run starts. A delete that
// is accepted but never completes would otherwise be started again every time the item fails, keeping it
// processing so the run never ends, whatever --max-wait-retries is set to.
const assuranceMaxDeleteAttempts = 3

// assuranceMaxWaitPolls caps how many times HandleWait checks a resource after one accepted delete before it
// fails the item, so the delete is started again (up to assuranceMaxDeleteAttempts times). libnuke sleeps at
// least 5 seconds between checks, so this allows at least 5 minutes per delete.
const assuranceMaxWaitPolls = 60

type Assurance struct{}

// IsSupportedRegion reports whether AWS Assurance is available in the region. SDK v2 configs don't skip
// regions a service isn't in, and the dual-stack endpoint doesn't resolve there, so without this every
// lister would fail in every other region.
func (a *Assurance) IsSupportedRegion(region string) bool {
	// ref: https://docs.aws.amazon.com/assurance/latest/userguide/setting-up.html#setting-up-regions
	supportedRegions := []string{
		"us-east-1",
		"us-west-2",
		"ap-northeast-1",
		"ap-southeast-2",
		"eu-west-1",
	}

	return slices.Contains(supportedRegions, region)
}

func assuranceIsNotFound(err error) bool {
	var notFound *assurancetypes.ResourceNotFoundException
	return errors.As(err, &notFound)
}

// assuranceEnvironments returns the environments of the account. The listers of the resources inside an
// environment use it, so a failure is returned rather than hidden.
func assuranceEnvironments(ctx context.Context, svc AssuranceAPI) ([]assurancetypes.EnvironmentSummary, error) {
	var environments []assurancetypes.EnvironmentSummary

	paginator := assurance.NewListEnvironmentsPaginator(svc, &assurance.ListEnvironmentsInput{
		MaxResults: aws.Int32(assuranceMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		environments = append(environments, resp.Environments...)
	}

	return environments, nil
}

// assuranceTags returns the tags of an AWS Assurance resource. A resource has at most 50 tags, which is one
// ListTagsForResource response. Tags only feed filters, so a failure is logged and the resource is kept
// without tags rather than failing the whole listing.
func assuranceTags(ctx context.Context, svc AssuranceAPI, logger *logrus.Entry, arn *string) map[string]string {
	resp, err := svc.ListTagsForResource(ctx, &assurance.ListTagsForResourceInput{
		ResourceArn: arn,
	})
	if err != nil {
		logger.WithError(err).Warnf("unable to fetch tags for assurance resource: %s", ptr.ToString(arn))
		return nil
	}

	tags := make(map[string]string, len(resp.Tags))
	for _, tag := range resp.Tags {
		tags[ptr.ToString(tag.Key)] = ptr.ToString(tag.Value)
	}

	return tags
}

// assuranceDeletion tracks the deletes of one AWS Assurance resource during a run, so that both the deletes it
// starts and the checks after each one are capped. libnuke calls Remove and then HandleWait on a failed item
// in the same pass, so an accepted delete that never completes would otherwise cycle forever.
type assuranceDeletion struct {
	// attempts counts the deletes that were accepted, or that found the resource gone, in this run. It is never
	// reset.
	attempts int
	// polls counts the HandleWait checks since the last accepted delete.
	polls int
	// removeErr is the error of the last Remove, or nil if it succeeded. HandleWait reports it while the resource
	// still exists.
	removeErr error
}

// remove runs del, unless the delete cap has been reached. A delete that is accepted or finds the resource
// already gone counts as an attempt and starts a new wait. Any other error is returned as is, so the item fails
// and the delete is retried on the next pass.
func (d *assuranceDeletion) remove(kind string, del func() error) error {
	if d.attempts >= assuranceMaxDeleteAttempts {
		d.removeErr = fmt.Errorf("%s deletion did not complete after %d attempts", kind, d.attempts)
		return d.removeErr
	}

	if err := del(); err != nil && !assuranceIsNotFound(err) {
		d.removeErr = err
		return err
	}

	d.attempts++
	d.polls = 0
	d.removeErr = nil

	return nil
}

// wait counts one HandleWait check of a resource that the check didn't find gone. It returns the error HandleWait
// must return instead of waiting: the error of the last Remove if it failed, so the item keeps its real reason, or
// a plain error once the resource has been checked assuranceMaxWaitPolls times since its delete was accepted.
//
// HandleWait looks the resource up before calling wait, even after a failed Remove or the last attempt. A
// resource that is gone by then makes HandleWait return nil, so libnuke lists it again and marks the item
// finished instead of failed. A connection has no lookup, so after a failed Remove its HandleWait returns nil
// without calling wait and libnuke's listing decides.
func (d *assuranceDeletion) wait(kind string) error {
	if d.removeErr != nil {
		return d.removeErr
	}

	d.polls++
	if d.polls > assuranceMaxWaitPolls {
		return fmt.Errorf("%s still exists %d checks after its delete was accepted", kind, assuranceMaxWaitPolls)
	}

	return nil
}
