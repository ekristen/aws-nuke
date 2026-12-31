package resources

import (
	"context"
	"fmt"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AmplifyGen3NetworkConnectorResource = "AmplifyGen3NetworkConnector"

func init() {
	registry.Register(&registry.Registration{
		Name:     AmplifyGen3NetworkConnectorResource,
		Scope:    nuke.Account,
		Resource: &AmplifyGen3NetworkConnector{},
		Lister:   &AmplifyGen3NetworkConnectorLister{},
		// A connector can't be deleted while it is attached to an environment. Deleting the app deletes its
		// environments, which should detach the connector.
		DependsOn: []string{
			AmplifyGen3AppResource,
			AmplifyGen3EnvironmentResource,
		},
		AlternativeResource: "AWS::AmplifyGen3::NetworkConnector",
	})
}

type AmplifyGen3NetworkConnectorLister struct {
	AmplifyGen3
	svc AmplifyGen3API
}

func (l *AmplifyGen3NetworkConnectorLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = amplifygen3.NewFromConfig(*opts.Config)
	}

	paginator := amplifygen3.NewListNetworkConnectorsPaginator(svc, &amplifygen3.ListNetworkConnectorsInput{
		MaxResults: aws.Int32(amplifyGen3MaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.NetworkConnectors {
			resources = append(resources, &AmplifyGen3NetworkConnector{
				svc:    svc,
				Name:   item.NetworkConnectorName,
				ARN:    item.NetworkConnectorArn,
				Status: item.Status,
				Tags:   amplifyGen3Tags(ctx, svc, opts.Logger, item.NetworkConnectorArn),
			})
		}
	}

	return resources, nil
}

// AmplifyGen3NetworkConnector is an Amplify Gen 3 network connector, which links environments to a VPC. It
// belongs to the account, not to an app. Deleting it is asynchronous and removes the network interfaces it
// created, through the connector's operator role.
type AmplifyGen3NetworkConnector struct {
	svc AmplifyGen3API

	Name   *string                                 `description:"The name of the network connector"`
	ARN    *string                                 `description:"The ARN of the network connector"`
	Status amplifygen3types.NetworkConnectorStatus `description:"The status of the network connector"`
	Tags   map[string]string                       `description:"The tags associated with the network connector"`

	// deleteAttempts counts the deletes Amplify accepted in this run. It is never reset.
	deleteAttempts int
	// waitChecks counts the HandleWait checks since the last accepted delete.
	waitChecks int
	// removeErr is the error of the last Remove, unless it succeeded or holds. HandleWait reports it.
	removeErr error
}

func (r *AmplifyGen3NetworkConnector) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.removeErr = amplifyGen3RemoveFailure(err)

	return err
}

func (r *AmplifyGen3NetworkConnector) remove(ctx context.Context) error {
	if r.deleteAttempts >= amplifyGen3MaxDeleteAttempts {
		return fmt.Errorf("network connector deletion did not complete after %d attempts", r.deleteAttempts)
	}

	_, err := r.svc.DeleteNetworkConnector(ctx, &amplifygen3.DeleteNetworkConnectorInput{
		NetworkConnectorName: r.Name,
	})
	if err == nil {
		r.startWait()
		return nil
	}
	if amplifyGen3IsNotFound(err) {
		return nil
	}

	// A conflict can mean the connector is changing state, or that it is still attached to an environment.
	// Any other error is returned as is.
	if !amplifyGen3IsConflict(err) {
		return err
	}

	connector, getErr := r.get(ctx)
	switch {
	case amplifyGen3IsNotFound(getErr):
		return nil
	case getErr != nil:
		return err
	case connector.Status == amplifygen3types.NetworkConnectorStatusDeleting:
		// A delete is already in progress. It counts as an attempt, so waiting on it stays capped.
		r.startWait()
		return nil
	case connector.Status == amplifygen3types.NetworkConnectorStatusCreating,
		connector.Status == amplifygen3types.NetworkConnectorStatusUpdating:
		// The transition ends on its own, so it is safe to hold.
		return liberrors.ErrHoldResource(fmt.Sprintf(
			"waiting for network connector to settle, status is %s", connector.Status))
	}

	// A connector that is still attached to an environment isn't held: the environment may be one the user
	// chose to keep. The conflict is returned as is to be retried.
	return err
}

// startWait records a delete that is in progress, and starts a new set of checks for it.
func (r *AmplifyGen3NetworkConnector) startWait() {
	r.deleteAttempts++
	r.waitChecks = 0
}

// HandleWait waits while the connector is being deleted, up to amplifyGen3MaxWaitChecks times per delete. Once
// it has settled in any status other than gone, the delete didn't complete, so an error is returned for the
// delete to be retried, up to amplifyGen3MaxDeleteAttempts times. If the last Remove failed, that error is
// returned.
func (r *AmplifyGen3NetworkConnector) HandleWait(ctx context.Context) error {
	connector, err := r.get(ctx)
	if amplifyGen3IsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}

	status := connector.Status
	if r.removeErr != nil {
		return amplifyGen3SettledError(r.removeErr, "", string(status))
	}

	switch status {
	case amplifygen3types.NetworkConnectorStatusDeleting:
		r.waitChecks++
		return amplifyGen3WaitError(r.waitChecks, fmt.Sprintf("network connector status is %s", status))
	case amplifygen3types.NetworkConnectorStatusDeleteFailed:
		return amplifyGen3SettledError(nil,
			fmt.Sprintf("network connector deletion failed (%s)", ptr.ToString(connector.StatusReason)),
			string(status))
	}

	return amplifyGen3SettledError(nil, "network connector is not being deleted", string(status))
}

func (r *AmplifyGen3NetworkConnector) get(ctx context.Context) (*amplifygen3.GetNetworkConnectorOutput, error) {
	return r.svc.GetNetworkConnector(ctx, &amplifygen3.GetNetworkConnectorInput{
		NetworkConnectorName: r.Name,
	})
}

func (r *AmplifyGen3NetworkConnector) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AmplifyGen3NetworkConnector) String() string {
	return ptr.ToString(r.Name)
}
