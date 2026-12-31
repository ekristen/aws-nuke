package resources

import (
	"context"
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

const CredentialBrokerCredentialProviderResource = "CredentialBrokerCredentialProvider" //nolint:gosec

// credentialBrokerProviderKind names a credential provider in messages.
const credentialBrokerProviderKind = "credential provider" //nolint:gosec

func init() {
	registry.Register(&registry.Registration{
		Name:                CredentialBrokerCredentialProviderResource,
		Scope:               nuke.Account,
		Resource:            &CredentialBrokerCredentialProvider{},
		Lister:              &CredentialBrokerCredentialProviderLister{},
		AlternativeResource: "AWS::CredentialBroker::CredentialProvider",
	})
}

type CredentialBrokerCredentialProviderLister struct {
	CredentialBroker
	svc CredentialBrokerControlAPI
}

func (l *CredentialBrokerCredentialProviderLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = credentialbrokercontrol.NewFromConfig(*opts.Config)
	}

	pools := credentialbrokercontrol.NewListCredentialProviderPoolsPaginator(svc,
		&credentialbrokercontrol.ListCredentialProviderPoolsInput{
			MaxResults: aws.Int32(credentialBrokerMaxResults),
		})

	for pools.HasMorePages() {
		resp, err := pools.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.Items {
			pool := &resp.Items[i]

			providers, err := credentialBrokerListProviders(ctx, svc, opts, pool)
			if err != nil {
				return nil, err
			}

			resources = append(resources, providers...)
		}
	}

	return resources, nil
}

// credentialBrokerListProviders lists the providers in one pool. A pool that is no longer found has no
// providers left, so it is skipped rather than failing the whole listing.
func credentialBrokerListProviders(ctx context.Context, svc CredentialBrokerControlAPI, opts *nuke.ListerOpts,
	pool *credentialbrokertypes.CredentialProviderPoolSummary) ([]resource.Resource, error) {
	resources := make([]resource.Resource, 0)

	paginator := credentialbrokercontrol.NewListCredentialProvidersPaginator(svc,
		&credentialbrokercontrol.ListCredentialProvidersInput{
			CredentialProviderPoolIdentifier: pool.CredentialProviderPoolId,
			MaxResults:                       aws.Int32(credentialBrokerMaxResults),
		})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if credentialBrokerIsNotFound(err) {
			return resources, nil
		}
		if err != nil {
			return nil, err
		}

		for i := range resp.Items {
			item := &resp.Items[i]
			resources = append(resources, &CredentialBrokerCredentialProvider{
				svc:          svc,
				ID:           item.CredentialProviderId,
				ARN:          item.CredentialProviderArn,
				Name:         item.Name,
				PoolID:       pool.CredentialProviderPoolId,
				PoolName:     pool.Name,
				ProviderType: item.ProviderType,
				Status:       item.Status,
				CreatedAt:    item.CreatedAt,
				UpdatedAt:    item.UpdatedAt,
				Tags:         credentialBrokerTags(ctx, svc, opts.Logger, item.CredentialProviderArn),
			})
		}
	}

	return resources, nil
}

// CredentialBrokerCredentialProvider is a credential provider. Its name is only unique within its pool, so
// the ARN identifies it.
type CredentialBrokerCredentialProvider struct {
	svc CredentialBrokerControlAPI

	ID           *string                              `description:"The ID of the credential provider"`
	ARN          *string                              `description:"The ARN of the credential provider" libnuke:"uniqueKey"`
	Name         *string                              `description:"The name of the credential provider, unique within its pool"`
	PoolID       *string                              `description:"The ID of the pool that contains the credential provider"`
	PoolName     *string                              `description:"The name of the pool that contains the credential provider"`
	ProviderType credentialbrokertypes.ProviderType   `description:"The type of credential the provider obtains (OAUTH or API_KEY)"`
	Status       credentialbrokertypes.ProviderStatus `description:"The status of the credential provider, such as READY or DELETING"`
	CreatedAt    *time.Time                           `description:"The time that the credential provider was created"`
	UpdatedAt    *time.Time                           `description:"The time that the credential provider was last updated"`
	Tags         map[string]string                    `description:"The tags associated with the credential provider"`

	deletion credentialBrokerDeletion
}

// Remove starts deleting the provider. The service also deletes the secrets it created for the provider; a
// secret the provider only references is left alone.
func (r *CredentialBrokerCredentialProvider) Remove(ctx context.Context) error {
	return r.deletion.record(r.remove(ctx))
}

func (r *CredentialBrokerCredentialProvider) remove(ctx context.Context) error {
	if err := r.deletion.begin(credentialBrokerProviderKind); err != nil {
		return err
	}

	_, err := r.svc.DeleteCredentialProvider(ctx, &credentialbrokercontrol.DeleteCredentialProviderInput{
		CredentialProviderPoolIdentifier: r.PoolID,
		CredentialProviderIdentifier:     r.ID,
	})
	if err == nil {
		r.deletion.started()
		return nil
	}
	if credentialBrokerIsNotFound(err) {
		return r.notFound(err)
	}

	// A conflict means the provider's status doesn't allow a delete right now. Whether that ends on its own
	// depends on the status, not on the conflict's reason. Any other error is returned as is.
	if !credentialBrokerIsConflict(err) {
		return err
	}

	provider, getErr := r.get(ctx)
	switch {
	case credentialBrokerIsNotFound(getErr):
		return r.notFound(err)
	case getErr != nil:
		return err
	case provider.Status == credentialbrokertypes.ProviderStatusDeleting:
		// Already being deleted. It counts as a started delete, so one that never finishes is still bounded.
		r.deletion.started()
		return nil
	case provider.Status == credentialbrokertypes.ProviderStatusCreating,
		provider.Status == credentialbrokertypes.ProviderStatusUpdating:
		return r.deletion.hold(credentialBrokerProviderKind, string(provider.Status), err)
	}

	return err
}

// notFound handles a provider the service reports as not found. That is how a deleted provider is reported,
// but also one that is still being created, so a provider listed as CREATING holds until it can be deleted.
func (r *CredentialBrokerCredentialProvider) notFound(err error) error {
	if r.Status != credentialbrokertypes.ProviderStatusCreating {
		return nil
	}

	return r.deletion.hold(credentialBrokerProviderKind, string(r.Status), err)
}

// HandleWait waits while the provider is being deleted. Once the provider is gone, libnuke's next listing
// finishes the item. A provider still in DELETING after credentialBrokerMaxChecks checks, or that settled
// without being deleted, fails the item so the delete is started again, up to
// credentialBrokerMaxDeleteAttempts times. If the last Remove failed, that error is returned.
func (r *CredentialBrokerCredentialProvider) HandleWait(ctx context.Context) error {
	if r.deletion.holding {
		return nil
	}

	status := ""
	provider, err := r.get(ctx)
	if err == nil {
		status = string(provider.Status)
	}

	return r.deletion.wait(credentialBrokerProviderKind, status, err)
}

func (r *CredentialBrokerCredentialProvider) get(
	ctx context.Context) (*credentialbrokercontrol.GetCredentialProviderOutput, error) {
	return r.svc.GetCredentialProvider(ctx, &credentialbrokercontrol.GetCredentialProviderInput{
		CredentialProviderPoolIdentifier: r.PoolID,
		CredentialProviderIdentifier:     r.ID,
	})
}

func (r *CredentialBrokerCredentialProvider) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *CredentialBrokerCredentialProvider) String() string {
	return ptr.ToString(r.Name)
}
