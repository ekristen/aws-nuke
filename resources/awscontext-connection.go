package resources

import (
	"context"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awscontext "github.com/aws/aws-sdk-go-v2/service/context"
	awscontexttypes "github.com/aws/aws-sdk-go-v2/service/context/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AWSContextConnectionResource = "AWSContextConnection"

func init() {
	registry.Register(&registry.Registration{
		Name:     AWSContextConnectionResource,
		Scope:    nuke.Account,
		Resource: &AWSContextConnection{},
		Lister:   &AWSContextConnectionLister{},
		// A connection can't be deleted while an agent context uses it.
		DependsOn: []string{
			AWSContextAgentContextResource,
		},
	})
}

type AWSContextConnectionLister struct {
	AWSContext
	svc AWSContextAPI
}

func (l *AWSContextConnectionLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = awscontext.NewFromConfig(*opts.Config)
	}

	paginator := awscontext.NewListConnectionsPaginator(svc, &awscontext.ListConnectionsInput{
		MaxResults: aws.Int32(awsContextMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.Items {
			item := &resp.Items[i]
			resources = append(resources, &AWSContextConnection{
				svc:       svc,
				ID:        item.Id,
				ARN:       item.Arn,
				Name:      item.Name,
				Type:      item.Type,
				Status:    item.Status,
				CreatedAt: item.CreatedAt,
				UpdatedAt: item.UpdatedAt,
				Tags:      awsContextTags(ctx, svc, opts.Logger, item.Arn),
			})
		}
	}

	return resources, nil
}

type AWSContextConnection struct {
	svc AWSContextAPI

	ID        *string                          `description:"The ID of the connection" libnuke:"uniqueKey"`
	ARN       *string                          `description:"The ARN of the connection"`
	Name      *string                          `description:"The name of the connection"`
	Type      awscontexttypes.ConnectionType   `description:"The type of data source the connection reads from"`
	Status    awscontexttypes.ConnectionStatus `description:"The status of the connection when it was listed"`
	CreatedAt *time.Time                       `description:"The time that the connection was created"`
	UpdatedAt *time.Time                       `description:"The time that the connection was last updated"`
	Tags      map[string]string                `description:"The tags associated with the connection"`

	// deleteAttempts counts the deletes AWS Context accepted in this run.
	deleteAttempts int
	// waitChecks counts the HandleWait checks since the last delete was accepted.
	waitChecks int
	// listedChecks counts the HandleWait checks since the last delete was accepted in which AWS Context no
	// longer returned the connection. Unlike waitChecks, checks while it was DELETING don't use them up, so
	// one that finishes deleting after the last attempt's wait ran out still finishes.
	listedChecks int
	// removeErr is the error of the last Remove, unless it succeeded. HandleWait reports it.
	removeErr error
}

func (r *AWSContextConnection) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.removeErr = awsContextRemoveFailure(err)

	return err
}

func (r *AWSContextConnection) remove(ctx context.Context) error {
	if r.deleteAttempts >= awsContextMaxDeleteAttempts {
		return fmt.Errorf("connection deletion did not complete after %d attempts", r.deleteAttempts)
	}

	// DELETE also removes the AWS Glue connection behind a Databricks or Snowflake connection, except the ones
	// named in its AWS Glue connection mappings. It has no effect on other connection types. Deleting a
	// connection that is gone or already being deleted succeeds.
	_, err := r.svc.DeleteConnection(ctx, &awscontext.DeleteConnectionInput{
		ConnectionId: r.ID,
		DeletionMode: awscontexttypes.DeletionModeDelete,
	})
	if err == nil {
		r.deleteAttempts++
		r.waitChecks = 0
		r.listedChecks = 0
		return nil
	}
	if awsContextIsNotFound(err) {
		return nil
	}

	// A conflict while an agent context still uses the connection ends only when that agent context is
	// deleted or updated, so it is returned as is to be retried, like any other error.
	return err
}

// HandleWait waits while the connection is being deleted, created or updated, for at most
// awsContextMaxWaitChecks checks after each delete. AWS Context documents that a connection can stay
// DELETING and that deleting it again finishes the cleanup, so an error is returned then for the delete to
// be retried, up to awsContextMaxDeleteAttempts times. The same goes for a connection that has settled in
// any other status. If the last Remove failed, that error is returned. Once AWS Context no longer returns
// the connection, nil is returned, even after the last attempt, so libnuke lists the connections again and
// finishes the item when it is gone.
func (r *AWSContextConnection) HandleWait(ctx context.Context) error {
	r.waitChecks++

	connection, err := r.svc.GetConnection(ctx, &awscontext.GetConnectionInput{
		ConnectionId: r.ID,
	})
	if awsContextIsNotFound(err) {
		r.listedChecks++
		return awsContextListedError(r.listedChecks, r.removeErr, "connection")
	}
	if err != nil {
		return err
	}

	status := connection.Status
	switch status {
	case awscontexttypes.ConnectionStatusDeleting,
		awscontexttypes.ConnectionStatusCreating,
		awscontexttypes.ConnectionStatusUpdating:
		if r.waitChecks > awsContextMaxWaitChecks {
			return awsContextSettledError(r.removeErr,
				fmt.Sprintf("connection is still changing after %d checks", awsContextMaxWaitChecks), string(status))
		}

		return liberrors.ErrWaitResource(fmt.Sprintf("connection status is %s", status))
	default:
		return awsContextSettledError(r.removeErr, "connection is not being deleted", string(status))
	}
}

func (r *AWSContextConnection) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AWSContextConnection) String() string {
	return awsContextString(r.Name, r.ID)
}
