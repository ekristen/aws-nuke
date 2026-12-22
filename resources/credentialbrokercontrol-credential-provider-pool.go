package resources

import (
	"context"
	"errors"
	"time"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/credentialbrokercontrol"
	credentialbrokertypes "github.com/aws/aws-sdk-go-v2/service/credentialbrokercontrol/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const CredentialBrokerCredentialProviderPoolResource = "CredentialBrokerCredentialProviderPool" //nolint:gosec

// credentialBrokerPoolKind names a credential provider pool in messages.
const credentialBrokerPoolKind = "credential provider pool" //nolint:gosec

// errCredentialBrokerPoolNotEmpty is returned for a pool that still contains providers. It is a plain error,
// not a hold: the providers may be kept by a filter or fail to delete, so the pool may never become empty.
var errCredentialBrokerPoolNotEmpty = errors.New("credential provider pool still contains credential providers")

func init() {
	registry.Register(&registry.Registration{
		Name:     CredentialBrokerCredentialProviderPoolResource,
		Scope:    nuke.Account,
		Resource: &CredentialBrokerCredentialProviderPool{},
		Lister:   &CredentialBrokerCredentialProviderPoolLister{},
		// A pool contains its providers, so remove them first. Remove doesn't rely on the order: it doesn't
		// delete a pool that still contains providers.
		DependsOn: []string{
			CredentialBrokerCredentialProviderResource,
		},
		AlternativeResource: "AWS::CredentialBroker::CredentialProviderPool",
	})
}

type CredentialBrokerCredentialProviderPoolLister struct {
	CredentialBroker
	svc CredentialBrokerControlAPI
}

func (l *CredentialBrokerCredentialProviderPoolLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = credentialbrokercontrol.NewFromConfig(*opts.Config)
	}

	paginator := credentialbrokercontrol.NewListCredentialProviderPoolsPaginator(svc,
		&credentialbrokercontrol.ListCredentialProviderPoolsInput{
			MaxResults: aws.Int32(credentialBrokerMaxResults),
		})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.Items {
			item := &resp.Items[i]
			resources = append(resources, &CredentialBrokerCredentialProviderPool{
				svc:       svc,
				ID:        item.CredentialProviderPoolId,
				ARN:       item.CredentialProviderPoolArn,
				Name:      item.Name,
				Status:    item.Status,
				CreatedAt: item.CreatedAt,
				UpdatedAt: item.UpdatedAt,
				Tags:      credentialBrokerTags(ctx, svc, opts.Logger, item.CredentialProviderPoolArn),
			})
		}
	}

	return resources, nil
}

type CredentialBrokerCredentialProviderPool struct {
	svc CredentialBrokerControlAPI

	ID        *string                      `description:"The ID of the credential provider pool"`
	ARN       *string                      `description:"The ARN of the credential provider pool" libnuke:"uniqueKey"`
	Name      *string                      `description:"The name of the credential provider pool"`
	Status    credentialbrokertypes.Status `description:"The status of the credential provider pool, such as READY or DELETING"`
	CreatedAt *time.Time                   `description:"The time that the credential provider pool was created"`
	UpdatedAt *time.Time                   `description:"The time that the credential provider pool was last updated"`
	Tags      map[string]string            `description:"The tags associated with the credential provider pool"`

	deletion credentialBrokerDeletion
}

// Remove starts deleting the pool once it contains no providers. The service also deletes the IAM Identity
// Center application it created for the pool, if any.
func (r *CredentialBrokerCredentialProviderPool) Remove(ctx context.Context) error {
	return r.deletion.record(r.remove(ctx))
}

func (r *CredentialBrokerCredentialProviderPool) remove(ctx context.Context) error {
	if err := r.deletion.begin(credentialBrokerPoolKind); err != nil {
		return err
	}

	// The API doesn't say what deleting a pool does to the providers still in it, and some of them may be
	// kept by a filter, so a pool is only deleted once it is empty. A pool that isn't found is left to the
	// delete to report.
	empty, err := r.isEmpty(ctx)
	switch {
	case err != nil && !credentialBrokerIsNotFound(err):
		return err
	case err == nil && !empty:
		return errCredentialBrokerPoolNotEmpty
	}

	_, err = r.svc.DeleteCredentialProviderPool(ctx, &credentialbrokercontrol.DeleteCredentialProviderPoolInput{
		CredentialProviderPoolIdentifier: r.ID,
	})
	if err == nil {
		r.deletion.started()
		return nil
	}
	if credentialBrokerIsNotFound(err) {
		return r.notFound(err)
	}

	// A conflict means the pool's status doesn't allow a delete right now. Whether that ends on its own
	// depends on the status, not on the conflict's reason. Any other error is returned as is.
	if !credentialBrokerIsConflict(err) {
		return err
	}

	pool, getErr := r.get(ctx)
	switch {
	case credentialBrokerIsNotFound(getErr):
		return r.notFound(err)
	case getErr != nil:
		return err
	case pool.Status == credentialbrokertypes.StatusDeleting:
		// Already being deleted. It counts as a started delete, so one that never finishes is still bounded.
		r.deletion.started()
		return nil
	case pool.Status == credentialbrokertypes.StatusCreating, pool.Status == credentialbrokertypes.StatusUpdating:
		return r.deletion.hold(credentialBrokerPoolKind, string(pool.Status), err)
	}

	return err
}

// isEmpty reports whether the pool contains no providers, including ones that are being deleted. A page
// can be empty while more remain, so it reads pages until it finds a provider or runs out.
func (r *CredentialBrokerCredentialProviderPool) isEmpty(ctx context.Context) (bool, error) {
	paginator := credentialbrokercontrol.NewListCredentialProvidersPaginator(r.svc,
		&credentialbrokercontrol.ListCredentialProvidersInput{
			CredentialProviderPoolIdentifier: r.ID,
			MaxResults:                       aws.Int32(credentialBrokerMaxResults),
		})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return false, err
		}

		if len(resp.Items) > 0 {
			return false, nil
		}
	}

	return true, nil
}

// notFound handles a pool the service reports as not found. That is how a deleted pool is reported, but also
// one that is still being created, so a pool listed as CREATING holds until it can be deleted.
func (r *CredentialBrokerCredentialProviderPool) notFound(err error) error {
	if r.Status != credentialbrokertypes.StatusCreating {
		return nil
	}

	return r.deletion.hold(credentialBrokerPoolKind, string(r.Status), err)
}

// HandleWait waits while the pool is being deleted. Once the pool is gone, libnuke's next listing finishes
// the item. A pool still in DELETING after credentialBrokerMaxChecks checks, or that settled without being
// deleted, fails the item so the delete is started again, up to credentialBrokerMaxDeleteAttempts times. If
// the last Remove failed, that error is returned.
func (r *CredentialBrokerCredentialProviderPool) HandleWait(ctx context.Context) error {
	if r.deletion.holding {
		return nil
	}

	status := ""
	pool, err := r.get(ctx)
	if err == nil {
		status = string(pool.Status)
	}

	return r.deletion.wait(credentialBrokerPoolKind, status, err)
}

func (r *CredentialBrokerCredentialProviderPool) get(
	ctx context.Context) (*credentialbrokercontrol.GetCredentialProviderPoolOutput, error) {
	return r.svc.GetCredentialProviderPool(ctx, &credentialbrokercontrol.GetCredentialProviderPoolInput{
		CredentialProviderPoolIdentifier: r.ID,
	})
}

func (r *CredentialBrokerCredentialProviderPool) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *CredentialBrokerCredentialProviderPool) String() string {
	return ptr.ToString(r.Name)
}
