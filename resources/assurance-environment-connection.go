package resources

import (
	"context"
	"errors"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/assurance"
	assurancetypes "github.com/aws/aws-sdk-go-v2/service/assurance/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AssuranceEnvironmentConnectionResource = "AssuranceEnvironmentConnection"

func init() {
	registry.Register(&registry.Registration{
		Name:     AssuranceEnvironmentConnectionResource,
		Scope:    nuke.Account,
		Resource: &AssuranceEnvironmentConnection{},
		Lister:   &AssuranceEnvironmentConnectionLister{},
	})
}

type AssuranceEnvironmentConnectionLister struct {
	Assurance
	svc AssuranceAPI
}

func (l *AssuranceEnvironmentConnectionLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = assurance.NewFromConfig(*opts.Config)
	}

	environments, err := assuranceEnvironments(ctx, svc)
	if err != nil {
		return nil, err
	}

	for _, env := range environments {
		paginator := assurance.NewListEnvironmentConnectionsPaginator(svc, &assurance.ListEnvironmentConnectionsInput{
			EnvironmentArn: env.EnvironmentArn,
			MaxResults:     aws.Int32(assuranceMaxResults),
		})

		for paginator.HasMorePages() {
			resp, err := paginator.NextPage(ctx)
			if assuranceIsNotFound(err) {
				// The environment was deleted after it was listed, which removes its connections too.
				break
			}
			if err != nil {
				return nil, err
			}

			for i := range resp.Items {
				resources = append(resources, newAssuranceEnvironmentConnection(svc, &env, &resp.Items[i]))
			}
		}
	}

	return resources, nil
}

func newAssuranceEnvironmentConnection(svc AssuranceAPI, env *assurancetypes.EnvironmentSummary,
	item *assurancetypes.EnvironmentConnectionSummary) *AssuranceEnvironmentConnection {
	connection := &AssuranceEnvironmentConnection{
		svc:             svc,
		ID:              item.ConnectionId,
		Type:            item.ConnectionType,
		Status:          item.Status,
		CreatedAt:       item.CreatedAt,
		EnvironmentARN:  env.EnvironmentArn,
		EnvironmentName: env.EnvironmentName,
	}

	if item.S3 != nil {
		connection.SourceURI = item.S3.SourceUri
	}
	if item.Github != nil {
		connection.GitHubAccount = item.Github.Account
	}
	if item.Sharepoint != nil {
		connection.SharePointTenantID = item.Sharepoint.TenantId
	}

	return connection
}

// AssuranceEnvironmentConnection is an evidence source connected to an environment: an Amazon S3 location, a
// GitHub account or a SharePoint tenant. GitHub and SharePoint connections have an ID; an S3 connection has
// none and is identified by its source URI.
type AssuranceEnvironmentConnection struct {
	svc AssuranceAPI

	ID                 *string                         `description:"The ID of a GitHub or SharePoint connection" libnuke:"uniqueKey"`
	Type               assurancetypes.ConnectionType   `description:"The connection provider (s3, github or sharepoint)" libnuke:"uniqueKey"`
	Status             assurancetypes.ConnectionStatus `description:"The lifecycle status of the connection"`
	SourceURI          *string                         `description:"The Amazon S3 URI of an S3 connection" libnuke:"uniqueKey"`
	GitHubAccount      *string                         `description:"The GitHub account of a GitHub connection" libnuke:"uniqueKey"`
	SharePointTenantID *string                         `description:"The Entra tenant ID of a SharePoint connection" libnuke:"uniqueKey"`
	CreatedAt          *time.Time                      `description:"The time that the connection was created"`
	EnvironmentARN     *string                         `description:"The ARN of the environment the connection belongs to" libnuke:"uniqueKey"`
	EnvironmentName    *string                         `description:"The name of the environment the connection belongs to"`

	deletion assuranceDeletion
}

// Remove deletes the connection. The delete succeeds even when the connection doesn't exist, so whether it is
// gone is confirmed by the next listing. Deleting a connection doesn't delete evidence collected through it.
func (r *AssuranceEnvironmentConnection) Remove(ctx context.Context) error {
	return r.deletion.remove("environment connection", func() error {
		input, err := r.deleteInput()
		if err != nil {
			return err
		}

		_, err = r.svc.DeleteEnvironmentConnection(ctx, input)
		return err
	})
}

// deleteInput identifies the connection by its ID when it has one. An S3 connection has no ID, so it is
// identified by its source. A GitHub or SharePoint connection is only identified by its source if the listing
// returned no ID, since an environment can have more than one connection to the same provider.
func (r *AssuranceEnvironmentConnection) deleteInput() (*assurance.DeleteEnvironmentConnectionInput, error) {
	input := &assurance.DeleteEnvironmentConnectionInput{
		EnvironmentArn: r.EnvironmentARN,
	}

	switch {
	case r.ID != nil:
		input.ConnectionId = r.ID
	case r.SourceURI != nil:
		input.ProviderConfig = &assurancetypes.ConnectionProviderKeyMemberS3{
			Value: assurancetypes.S3ConnectionKey{SourceUri: r.SourceURI},
		}
	case r.GitHubAccount != nil:
		input.ProviderConfig = &assurancetypes.ConnectionProviderKeyMemberGithub{
			Value: assurancetypes.GitHubConnectionKey{Account: r.GitHubAccount},
		}
	case r.SharePointTenantID != nil:
		input.ProviderConfig = &assurancetypes.ConnectionProviderKeyMemberSharepoint{
			Value: assurancetypes.SharePointConnectionKey{TenantId: r.SharePointTenantID},
		}
	default:
		return nil, errors.New("connection has neither an ID nor a source to delete it by")
	}

	return input, nil
}

// HandleWait counts the checks after an accepted delete. There is no lookup for a single connection, so libnuke's
// listing decides whether it is gone; once it has been seen assuranceMaxWaitPolls times after one delete, an
// error is returned so the delete is started again.
//
// If the last Remove failed or was refused by the delete cap, nil is returned so the listing still runs. libnuke
// has already failed the item with that Remove's error, which it keeps while the connection is listed, and marks
// the item finished once it isn't.
func (r *AssuranceEnvironmentConnection) HandleWait(_ context.Context) error {
	if r.deletion.removeErr != nil {
		return nil
	}

	return r.deletion.wait("environment connection")
}

func (r *AssuranceEnvironmentConnection) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AssuranceEnvironmentConnection) String() string {
	for _, v := range []*string{r.ID, r.SourceURI, r.GitHubAccount, r.SharePointTenantID} {
		if v != nil {
			return *v
		}
	}

	return string(r.Type)
}
