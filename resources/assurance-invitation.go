package resources

import (
	"context"
	"fmt"
	"time"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/assurance"
	assurancetypes "github.com/aws/aws-sdk-go-v2/service/assurance/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AssuranceInvitationResource = "AssuranceInvitation"

func init() {
	registry.Register(&registry.Registration{
		Name:     AssuranceInvitationResource,
		Scope:    nuke.Account,
		Resource: &AssuranceInvitation{},
		Lister:   &AssuranceInvitationLister{},
	})
}

type AssuranceInvitationLister struct {
	Assurance
	svc AssuranceAPI
}

// List returns the invitations that the account's environments sent to other accounts, including the ones that
// were accepted and are now live connections. Invitations sent to this account are owned by other accounts and
// aren't listed.
func (l *AssuranceInvitationLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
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
		paginator := assurance.NewListOutboundInvitationsPaginator(svc, &assurance.ListOutboundInvitationsInput{
			EnvironmentArn: env.EnvironmentArn,
			MaxResults:     aws.Int32(assuranceMaxResults),
		})

		for paginator.HasMorePages() {
			resp, err := paginator.NextPage(ctx)
			if assuranceIsNotFound(err) {
				// The environment was deleted after it was listed, which removes its invitations too.
				break
			}
			if err != nil {
				return nil, err
			}

			for _, item := range resp.InvitationSummaries {
				resources = append(resources, &AssuranceInvitation{
					svc:              svc,
					InviteeAccountID: item.InviteeAccountId,
					Status:           item.Status,
					ExpiresAt:        item.ExpiresAt,
					EnvironmentARN:   env.EnvironmentArn,
					EnvironmentName:  env.EnvironmentName,
				})
			}
		}
	}

	return resources, nil
}

// AssuranceInvitation is an invitation that an environment sent to another account. Once accepted, it is the
// live connection through which the environment evaluates that account. Deleting it withdraws the invitation or
// removes the connection, and AWS Assurance keeps the record with the status REVOKED.
type AssuranceInvitation struct {
	svc AssuranceAPI

	InviteeAccountID *string                         `description:"The ID of the invited account" libnuke:"uniqueKey"`
	Status           assurancetypes.InvitationStatus `description:"The lifecycle status of the invitation"`
	ExpiresAt        *time.Time                      `description:"The time that a pending invitation expires"`
	EnvironmentARN   *string                         `description:"The ARN of the environment that sent the invitation" libnuke:"uniqueKey"`
	EnvironmentName  *string                         `description:"The name of the environment that sent the invitation"`

	deletion assuranceDeletion
}

// Filter skips invitations that no longer grant access. A revoked, rejected or expired invitation can't be
// accepted and evaluates nothing, and deleting it changes nothing, since deleting is what revokes an
// invitation. These are end states, not transitions, so a stuck delete is never hidden.
func (r *AssuranceInvitation) Filter() error {
	if assuranceInvitationInactive(r.Status) {
		return fmt.Errorf("invitation is %s", r.Status)
	}

	return nil
}

// Remove withdraws a pending invitation or removes an active connection. An invitation or environment that is
// already gone counts as removed.
func (r *AssuranceInvitation) Remove(ctx context.Context) error {
	return r.deletion.remove("invitation", func() error {
		_, err := r.svc.DeleteInvitation(ctx, &assurance.DeleteInvitationInput{
			EnvironmentArn:   r.EnvironmentARN,
			InviteeAccountId: r.InviteeAccountID,
		})
		return err
	})
}

// HandleWait waits until the invitation no longer grants access, up to assuranceMaxWaitPolls checks per delete.
// The lookup comes first even if the last Remove failed or was refused by the delete cap, so an invitation that is
// gone or inactive by then still ends finished. While it grants access, the error of the last Remove is returned.
func (r *AssuranceInvitation) HandleWait(ctx context.Context) error {
	resp, err := r.svc.GetInvitation(ctx, &assurance.GetInvitationInput{
		EnvironmentArn:   r.EnvironmentARN,
		InviteeAccountId: r.InviteeAccountID,
	})
	if assuranceIsNotFound(err) || (err == nil && assuranceInvitationInactive(resp.Status)) {
		return nil
	}

	if waitErr := r.deletion.wait("invitation"); waitErr != nil {
		return waitErr
	}
	if err != nil {
		return err
	}

	return liberrors.ErrWaitResource(fmt.Sprintf("waiting for invitation to be revoked, status is %s", resp.Status))
}

func (r *AssuranceInvitation) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AssuranceInvitation) String() string {
	return ptr.ToString(r.InviteeAccountID)
}

// assuranceInvitationInactive reports whether an invitation is in an end state that grants no access. Any other
// status, including one a newer SDK might add, is treated as still granting access.
func assuranceInvitationInactive(status assurancetypes.InvitationStatus) bool {
	switch status {
	case assurancetypes.InvitationStatusRevoked,
		assurancetypes.InvitationStatusRejected,
		assurancetypes.InvitationStatusExpired:
		return true
	default:
		return false
	}
}
